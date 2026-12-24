from fastapi import FastAPI, HTTPException, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field
from typing import Annotated, List, Dict, Optional, Any, Union
import hmac
import os
from urllib.parse import urlparse
import chromadb
import numpy as np
from sklearn.cluster import KMeans, AgglomerativeClustering
from openai import OpenAI, OpenAIError
from dotenv import load_dotenv
from app.question_clustering import (
    MIN_ITEMS_FOR_CLUSTERING,
    assign_to_nearest_cluster,
    cluster_for_questions,
    recommended_cluster_count,
)

load_dotenv()

app = FastAPI(title="Idobata Embedding Service")

# このサービスを呼ぶのは idea-backend だけ（ブラウザからは呼ばない）ので、CORS は許可しない。
# /api/* には、idea-backend と共有する鍵（PYTHON_SERVICE_API_KEY）を x-service-key ヘッダーで求める。
# PR #532 の積み直し。埋め込みの接続先の API キーをヘッダーで受け取るので、鍵なしで呼ばれると
# 他人のキーで埋め込みを作られてしまうため。
SERVICE_KEY_HEADER = "x-service-key"

if not os.getenv("PYTHON_SERVICE_API_KEY"):
    print(
        "ERROR: PYTHON_SERVICE_API_KEY is not set. "
        "All /api/* requests will be rejected with 503 until it is set "
        "(set the same value for idea-backend and python-service)."
    )


@app.middleware("http")
async def require_service_key(request: Request, call_next):
    """/api/* へのリクエストに、idea-backend と共有する鍵を求める"""
    if not request.url.path.startswith("/api/"):
        return await call_next(request)

    expected = os.getenv("PYTHON_SERVICE_API_KEY", "")
    if not expected:
        print("ERROR: rejected /api/* request because PYTHON_SERVICE_API_KEY is not set")
        return JSONResponse(
            status_code=503,
            content={"detail": "PYTHON_SERVICE_API_KEY is not configured"},
        )

    provided = request.headers.get(SERVICE_KEY_HEADER, "")
    # 鍵の比較にかかる時間から鍵を推測されないよう、一定時間で比べる
    if not hmac.compare_digest(provided.encode("utf-8"), expected.encode("utf-8")):
        return JSONResponse(status_code=401, content={"detail": "Invalid service key"})

    return await call_next(request)

# 埋め込みの接続先（URL と API キー）は、backend が呼び出しのたびにヘッダーで渡す（Issue #552）。
# 送り先を環境変数で決めないのは、管理画面で選んだ接続先（OpenRouter・OpenAI 互換・Azure OpenAI）をすぐ反映するため。
EMBEDDING_BASE_URL_HEADER = "X-Embedding-Base-URL"
EMBEDDING_API_KEY_HEADER = "X-Embedding-API-Key"


def read_embedding_destination(request: Request) -> tuple[str | None, str | None]:
    """リクエストのヘッダーから、埋め込みの接続先の URL と API キーを読む。"""
    return (
        request.headers.get(EMBEDDING_BASE_URL_HEADER),
        request.headers.get(EMBEDDING_API_KEY_HEADER),
    )


def get_openai_client(base_url: str | None, api_key: str | None) -> OpenAI:
    """
    backend から受け取った接続先の OpenAI クライアントを作る。

    API キーが無いときは、管理画面での登録を促す理由で断る。
    URL が無い、または http・https 以外のときは、外へ送らずに断る（共有の鍵で守っていても、送り先を限るため）。
    """
    if not api_key:
        raise HTTPException(
            status_code=500,
            detail="埋め込みの接続先の API キーが設定されていません。管理画面のシステム設定で登録してください。",
        )
    if not base_url or urlparse(base_url).scheme not in ("http", "https"):
        raise HTTPException(
            status_code=400,
            detail="埋め込みの接続先の URL が正しく渡されていません（http か https の URL が必要です）。",
        )
    return OpenAI(base_url=base_url, api_key=api_key)


CHROMA_DB_PATH = "/data/chroma"
print(f"DEBUG: Initializing ChromaDB with path: {CHROMA_DB_PATH}")

try:
    chroma_client = chromadb.PersistentClient(path=CHROMA_DB_PATH)
    print(f"DEBUG: ChromaDB client initialized successfully")
    
    # Check if directory exists and is writable
    import os
    if os.path.exists(CHROMA_DB_PATH):
        print(f"DEBUG: ChromaDB path exists: {CHROMA_DB_PATH}")
        print(f"DEBUG: Path is {'writable' if os.access(CHROMA_DB_PATH, os.W_OK) else 'not writable'}")
        print(f"DEBUG: Directory contents: {os.listdir(CHROMA_DB_PATH)}")
    else:
        print(f"WARNING: ChromaDB path does not exist: {CHROMA_DB_PATH}")
        print(f"DEBUG: Parent directory exists: {os.path.exists(os.path.dirname(CHROMA_DB_PATH))}")
    
except Exception as e:
    print(f"ERROR during ChromaDB initialization: {str(e)}")
    raise e


def get_collection(collection_name: str):
    """指定されたコレクション名でChromaDBコレクションを取得または作成する（書き込み用）。"""
    return chroma_client.get_or_create_collection(
        name=collection_name,
        metadata={"hnsw:space": "cosine"}
    )

def get_existing_collection(collection_name: str):
    """指定されたコレクション名の既存コレクションを取得する（読み取り用）。
    コレクションが存在しない場合は HTTPException(404) を発生させる。"""
    try:
        return chroma_client.get_collection(name=collection_name)
    except chromadb.errors.NotFoundError:
        raise HTTPException(
            status_code=404,
            detail=f"コレクション '{collection_name}' が存在しません。先に埋め込みを生成してください。"
        )

# ChromaDBコレクション名の制約型: 空文字列とスラッシュを拒否
CollectionName = Annotated[str, Field(..., min_length=1, pattern=r'^[^/]+$')]

class Item(BaseModel):
    id: str
    text: str
    topicId: str
    questionId: Optional[str] = None
    itemType: str  # "problem" or "solution"

class EmbeddingRequest(BaseModel):
    items: List[Item]
    model: str = "openai/text-embedding-3-small"
    collectionName: CollectionName

class EmbeddingResponse(BaseModel):
    status: str
    generatedCount: int
    collectionCount: int = 0
    errors: List[str] = []

class SearchFilter(BaseModel):
    topicId: str
    questionId: Optional[str] = None
    itemType: str  # "problem" or "solution"

class SearchRequest(BaseModel):
    queryVector: List[float]
    filter: SearchFilter
    k: int = 5
    collectionName: CollectionName

class SearchResult(BaseModel):
    id: str
    similarity: float

class SearchResponse(BaseModel):
    results: List[SearchResult]

class ClusteringFilter(BaseModel):
    topicId: str
    questionId: Optional[str] = None
    itemType: str  # "problem" or "solution"

class ClusteringRequest(BaseModel):
    filter: ClusteringFilter
    method: str  # "kmeans" or "hierarchical"
    params: Dict[str, Any]
    collectionName: CollectionName

class ClusterItem(BaseModel):
    id: str
    cluster: int

class ClusteringResponse(BaseModel):
    # Allow either a list of flat clusters or a nested tree structure
    clusters: Union[List[ClusterItem], Dict[str, Any]] = Field(
        ..., description="List of items with cluster assignments (kmeans) or a nested tree structure (hierarchical)"
    )

async def generate_embeddings(
    texts: List[str],
    model: str = "openai/text-embedding-3-small",
    base_url: str | None = None,
    api_key: str | None = None,
) -> List[List[float]]:
    client = get_openai_client(base_url, api_key)
    try:
        print(f"DEBUG: Generating embeddings for {len(texts)} texts")
        if texts:
            print(f"DEBUG: First text sample: {texts[0][:100]}...")

        # Process in batches of 100 to avoid API limits
        batch_size = 100
        all_embeddings = []

        for i in range(0, len(texts), batch_size):
            batch_texts = texts[i:i+batch_size]
            print(f"DEBUG: Processing batch {i//batch_size + 1} with {len(batch_texts)} texts")

            response = client.embeddings.create(
                input=batch_texts,
                model=model,
                encoding_format="float"
            )
            
            batch_embeddings = [embedding.embedding for embedding in response.data]
            all_embeddings.extend(batch_embeddings)
            print(f"DEBUG: Generated {len(batch_embeddings)} embeddings in this batch")
        
        print(f"DEBUG: Generated {len(all_embeddings)} embeddings in total")
        if all_embeddings:
            print(f"DEBUG: First embedding dimensions: {len(all_embeddings[0])}")
            print(f"DEBUG: First embedding sample: {all_embeddings[0][:5]}...")
        
        return all_embeddings
    except Exception as e:
        print(f"ERROR in generate_embeddings: {str(e)}")
        raise HTTPException(status_code=500, detail=f"Error generating embeddings: {str(e)}")

@app.get("/")
async def root():
    return {"message": "Idobata Embedding Service API"}

@app.post("/api/embeddings/generate", response_model=EmbeddingResponse)
async def create_embeddings(request: EmbeddingRequest, http_request: Request):
    print(f"DEBUG: Received embedding request with {len(request.items)} items")

    if not request.items:
        print("DEBUG: No items to process")
        return EmbeddingResponse(status="success", generatedCount=0, collectionCount=0)

    texts = [item.text for item in request.items]
    ids = [item.id for item in request.items]

    print(f"DEBUG: Processing items with IDs: {ids}")
    print(f"DEBUG: First item ID: {ids[0]}, text sample: {texts[0][:100]}...")

    # 埋め込みの接続先は backend がヘッダーで渡す（Issue #552）
    base_url, api_key = read_embedding_destination(http_request)

    try:
        print("DEBUG: Calling generate_embeddings function")
        embeddings = await generate_embeddings(texts, model=request.model, base_url=base_url, api_key=api_key)
        print(f"DEBUG: Successfully generated {len(embeddings)} embeddings")
        
        metadatas = [
            {
                "topicId": item.topicId,
                "questionId": item.questionId if item.questionId else "",
                "itemType": item.itemType
            }
            for item in request.items
        ]
        
        print(f"DEBUG: Prepared metadata for {len(metadatas)} items")
        print(f"DEBUG: First item metadata: {metadatas[0]}")
        
        collection = get_collection(request.collectionName)
        print("DEBUG: About to upsert to ChromaDB collection")
        print(f"DEBUG: Collection name: {collection.name}")
        print(f"DEBUG: Embeddings shape: {len(embeddings)} items, first embedding dimension: {len(embeddings[0])}")

        # Verify data types before upserting
        print(f"DEBUG: IDs type: {type(ids)}, first ID: {ids[0]}, type: {type(ids[0])}")
        print(f"DEBUG: Embeddings type: {type(embeddings)}, first embedding type: {type(embeddings[0])}")
        print(f"DEBUG: Metadatas type: {type(metadatas)}, first metadata type: {type(metadatas[0])}")

        try:
            collection.upsert(
                embeddings=embeddings,
                metadatas=metadatas,
                ids=ids
            )
            print("DEBUG: Successfully upserted embeddings to ChromaDB")
            
            # Verify the embeddings were stored by querying one
            verify_result = collection.get(
                ids=[ids[0]],
                include=["embeddings", "metadatas"]
            )
            
            if verify_result and verify_result["ids"]:
                print(f"DEBUG: Verified embedding storage - found ID: {verify_result['ids'][0]}")
                print(f"DEBUG: Retrieved embedding dimensions: {len(verify_result['embeddings'][0])}")
                print(f"DEBUG: Retrieved embedding sample: {verify_result['embeddings'][0][:5]}...")
                print(f"DEBUG: Retrieved metadata: {verify_result['metadatas'][0]}")
            else:
                print("ERROR: Failed to verify embedding storage - could not retrieve the embedding")
        except Exception as upsert_error:
            print(f"ERROR during ChromaDB upsert: {str(upsert_error)}")
            raise upsert_error
        
        collection_count = collection.count()
        return EmbeddingResponse(
            status="success",
            generatedCount=len(embeddings),
            collectionCount=collection_count
        )

    except HTTPException:
        # HTTPException（APIキー未設定等）はそのまま伝播させる
        raise
    except OpenAIError as e:
        print(f"ERROR in create_embeddings (OpenAI API): {str(e)}")
        return EmbeddingResponse(
            status="error",
            generatedCount=0,
            collectionCount=0,
            errors=[str(e)]
        )
    except chromadb.errors.ChromaError as e:
        print(f"ERROR in create_embeddings (ChromaDB): {str(e)}")
        return EmbeddingResponse(
            status="error",
            generatedCount=0,
            collectionCount=0,
            errors=[str(e)]
        )
    except Exception as e:
        print(f"ERROR in create_embeddings: {str(e)}")
        return EmbeddingResponse(
            status="error",
            generatedCount=0,
            collectionCount=0,
            errors=[str(e)]
        )

@app.post("/api/vectors/search", response_model=SearchResponse)
async def search_vectors(request: SearchRequest):
    print(f"DEBUG search_vectors: Received request for topicId={request.filter.topicId}, itemType={request.filter.itemType}, k={request.k}")
    print(f"DEBUG search_vectors: Query vector sample (first 5 dims): {request.queryVector[:5]}")

    collection = get_existing_collection(request.collectionName)
    where_filter = {"$and": [{"topicId": request.filter.topicId}]}
    
    if request.filter.questionId:
        where_filter["$and"].append({"questionId": request.filter.questionId})
    
    where_filter["$and"].append({"itemType": request.filter.itemType})
    
    print(f"DEBUG search_vectors: ChromaDB where_filter: {where_filter}")
    
    try:
        results = collection.query(
            query_embeddings=[request.queryVector],
            n_results=request.k,
            where=where_filter,
            include=["distances", "metadatas", "embeddings"] # Include embeddings for debugging
        )
        print(f"DEBUG search_vectors: ChromaDB raw results: {results}") # Log the raw result
        
    except Exception as query_error:
        print(f"ERROR search_vectors: ChromaDB query failed: {str(query_error)}")
        raise HTTPException(status_code=500, detail=f"ChromaDB query failed: {str(query_error)}")

    search_results = []
    if results and results["ids"] and results["ids"][0]:
        print(f"DEBUG search_vectors: Processing {len(results['ids'][0])} results.")
        # Log retrieved embedding sample for the first result if available
        if results.get("embeddings") and len(results["embeddings"]) > 0 and len(results["embeddings"][0]) > 0:
             first_retrieved_embedding = results["embeddings"][0][0]
             print(f"DEBUG search_vectors: First result ({results['ids'][0][0]}) embedding sample: {first_retrieved_embedding[:5]}")
        else:
             print("DEBUG search_vectors: Embeddings not included in results.")

        # Process results
        # Process results if they exist inside the main 'if' block
        for i in range(len(results["ids"][0])):
            search_results.append(
                SearchResult(
                    id=results["ids"][0][i],
                    # Using distance directly as returned by ChromaDB (lower is better for cosine)
                    similarity=float(results["distances"][0][i])
                )
            )
    else:
         # This case handles when the ChromaDB query itself returns empty lists
         print("DEBUG search_vectors: No results found in ChromaDB response (empty lists).")

    # Return the potentially populated search_results list
    return SearchResponse(results=search_results)

    # Return the potentially populated search_results list
    return SearchResponse(results=search_results)

# Helper function to build the tree structure from AgglomerativeClustering results
def build_tree(model, item_ids):
    n_samples = len(item_ids)
    children = model.children_
    n_nodes = children.shape[0] # Number of merge operations
    nodes = {}

    # Initialize leaf nodes
    for i in range(n_samples):
        nodes[i] = {"is_leaf": True, "item_id": item_ids[i], "count": 1}

    # Build internal nodes iteratively
    for i in range(n_nodes):
        node_id = n_samples + i # ID for the new internal node
        child1_id, child2_id = children[i] # IDs of the nodes being merged

        node1 = nodes[child1_id]
        node2 = nodes[child2_id]

        nodes[node_id] = {
            "is_leaf": False,
            "children": [node1, node2],
            "count": node1.get("count", 0) + node2.get("count", 0),
        }
        # Optional: Clean up child nodes from the dictionary if memory becomes an issue for very large trees
        # del nodes[child1_id]
        # del nodes[child2_id]

    # The root node is the last one created, handle case with only one cluster/node
    root_node_id = n_samples + n_nodes - 1 if n_nodes > 0 else 0
    return nodes.get(root_node_id)

@app.post("/api/vectors/cluster", response_model=ClusteringResponse)
async def cluster_vectors(request: ClusteringRequest):
    collection = get_existing_collection(request.collectionName)
    where_filter = {"$and": [{"topicId": request.filter.topicId}]}
    
    if request.filter.questionId:
        where_filter["$and"].append({"questionId": request.filter.questionId})
    
    where_filter["$and"].append({"itemType": request.filter.itemType})
    
    # Fetch all relevant embeddings first
    # Use collection.get() for potentially better performance when fetching many items by filter
    results = collection.get(
        where=where_filter,
        include=["embeddings", "metadatas"],
        # limit=1000 # Add a limit if necessary, default might be 100
    )
    
    if not results or not results["ids"]:
        print(f"DEBUG cluster_vectors: No items found for filter: {where_filter}")
        return ClusteringResponse(clusters=[])
    
    item_ids = results["ids"]
    embeddings_list = results["embeddings"]

    # Explicitly check if the list is None or empty
    if embeddings_list is None or len(embeddings_list) == 0:
         print(f"DEBUG cluster_vectors: No embeddings found for items: {item_ids}")
         # Return null for clusters field consistent with API definition for empty/error cases
         return ClusteringResponse(clusters=None)
    embeddings_array = np.array(embeddings_list)

    if request.method == "kmeans":
        n_clusters_req = request.params.get("n_clusters", 5) # Default to 5 for kmeans
        n_clusters = 5 # Default value
        # Ensure n_clusters is an integer
        try:
            n_clusters = int(n_clusters_req)
            if n_clusters < 1:
                 print(f"WARNING: n_clusters must be at least 1 for k-means. Defaulting to 5.")
                 n_clusters = 5
        except (ValueError, TypeError):
            print(f"WARNING: Invalid n_clusters value for k-means: {n_clusters_req}. Defaulting to 5.")
            n_clusters = 5

        print(f"DEBUG cluster_vectors: Running K-Means with n_clusters={n_clusters}")
        try:
            # Use n_init='auto' or a specific number like 10 to avoid warnings
            model = KMeans(n_clusters=n_clusters, n_init='auto')
            labels = model.fit_predict(embeddings_array)
        except Exception as kmeans_error:
            print(f"ERROR cluster_vectors: KMeans failed: {str(kmeans_error)}")
            raise HTTPException(status_code=500, detail=f"KMeans clustering failed: {str(kmeans_error)}")

    elif request.method == "hierarchical":
        # Hierarchical clustering now takes no parameters from the request.
        # We will compute the full tree by setting distance_threshold=0.
        linkage = request.params.get("linkage", "ward") # Allow specifying linkage, default to 'ward'

        # --- Parameters for AgglomerativeClustering to compute the full tree ---
        model_params = {
            'linkage': linkage,
            'distance_threshold': 0, # Compute the full tree
            'n_clusters': None      # Must be None when distance_threshold is set
        }
        # 'ward' linkage requires euclidean metric (default).
        # If using a different linkage that works better with cosine distance (like 'average' or 'complete'),
        # you might consider adding 'metric': 'cosine'.
        # if linkage != 'ward':
        #     model_params['metric'] = 'cosine'

        print(f"DEBUG cluster_vectors: Using Hierarchical (full tree) with linkage={linkage}")

        try:
            print(f"DEBUG cluster_vectors: Initializing AgglomerativeClustering with params: {model_params}")
            model = AgglomerativeClustering(**model_params)
            model.fit(embeddings_array) # Fit the model to compute the linkage matrix
        except Exception as model_error:
             print(f"ERROR cluster_vectors: AgglomerativeClustering failed: {str(model_error)}")
             raise HTTPException(status_code=500, detail=f"Clustering model execution failed ({type(model_error).__name__}): {str(model_error)}")

        # Build the tree structure using the computed model attributes
        print(f"DEBUG cluster_vectors: Building tree structure...")
        tree_structure = build_tree(model, item_ids)

        if not tree_structure:
             print(f"ERROR cluster_vectors: Failed to build tree structure.")
             raise HTTPException(status_code=500, detail="Failed to build hierarchical tree structure")

        # Return the hierarchical structure
        return ClusteringResponse(clusters=tree_structure)

    else: # Should not be reached if method is validated earlier, but good practice
        raise HTTPException(status_code=400, detail=f"Unsupported clustering method: {request.method}")

    # This part is now only reached for kmeans
    clusters = []
    for i, label in enumerate(labels):
        item_id = item_ids[i] # Use item_ids fetched via get()
        clusters.append(
            ClusterItem(
                id=item_id,
                cluster=int(label) # Ensure label is int
            )
        )

    return ClusteringResponse(clusters=clusters)

class TransientEmbeddingRequest(BaseModel):
    text: str
    model: str = "openai/text-embedding-3-small"

class TransientEmbeddingResponse(BaseModel):
    embedding: List[float]

@app.post("/api/embeddings/transient", response_model=TransientEmbeddingResponse)
async def create_transient_embedding(request: TransientEmbeddingRequest, http_request: Request):
    # 埋め込みの接続先は backend がヘッダーで渡す（Issue #552）
    base_url, api_key = read_embedding_destination(http_request)
    try:
        embeddings = await generate_embeddings([request.text], model=request.model, base_url=base_url, api_key=api_key)
        return TransientEmbeddingResponse(embedding=embeddings[0])
    except HTTPException:
        # HTTPException（APIキー未設定等）はそのまま伝播させる
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Error generating embedding: {str(e)}")


class QuestionClusteringItem(BaseModel):
    id: str
    text: str


class QuestionClusteringRequest(BaseModel):
    """重要論点のために課題をクラスタに分けるリクエスト（issue #277）"""

    items: List[QuestionClusteringItem]
    # クラスタ分けに加えず、最も近いクラスタに割り当てるだけの文（解決策など。issue #277 の立場の判定のため）
    assignItems: List[QuestionClusteringItem] = []
    model: str = "openai/text-embedding-3-small"
    seed: int = 0


class QuestionCluster(BaseModel):
    label: int
    # クラスタに属する課題の ID（重心に近い順）
    memberIds: List[str]
    # このクラスタに割り当てた assignItems の ID（重心に近い順）。assignItems が無ければ空
    assignedIds: List[str]


class QuestionCoordinate(BaseModel):
    """散布図のための、意見ごとの2次元の座標（クラスタ分けに使った UMAP の座標。issue #301）"""

    id: str
    x: float
    y: float


class QuestionClusteringResponse(BaseModel):
    nClusters: int
    seed: int
    clusters: List[QuestionCluster]
    # 入力と同じ順
    coordinates: List[QuestionCoordinate]


@app.post("/api/questions/cluster", response_model=QuestionClusteringResponse)
async def cluster_questions(request: QuestionClusteringRequest, http_request: Request):
    """
    課題の文をその場で埋め込み（ChromaDB には保存しない）、重要論点のためのクラスタに分ける。

    個数は件数から推奨式で決め、乱数の種はリクエストの値を使う。
    散布図のため、クラスタ分けに使った2次元の座標も意見ごとに返す（issue #301）。
    assignItems（解決策など）は課題と一緒に埋め込むが、クラスタ分けと座標には加えず、
    元の埋め込みの空間で重心が最も近いクラスタに割り当てて assignedIds で返す（issue #277）。
    件数が MIN_ITEMS_FOR_CLUSTERING 未満なら、埋め込みを呼ばずに 400 を返す。
    """
    if len(request.items) < MIN_ITEMS_FOR_CLUSTERING:
        raise HTTPException(
            status_code=400,
            detail=f"課題が{MIN_ITEMS_FOR_CLUSTERING}件未満のため、クラスタに分けられません（{len(request.items)}件）",
        )
    base_url, api_key = read_embedding_destination(http_request)
    # 課題と割り当てるだけの文を1回で埋め込み、あとで分ける（課題が先）
    all_embeddings = await generate_embeddings(
        [item.text for item in request.items]
        + [item.text for item in request.assignItems],
        model=request.model,
        base_url=base_url,
        api_key=api_key,
    )
    embeddings = np.array(all_embeddings[: len(request.items)])
    assign_embeddings = np.array(all_embeddings[len(request.items) :])
    n_clusters = recommended_cluster_count(len(request.items))
    # UMAP・KMeans は CPU を使う同期処理で、初回は numba のコンパイルにも時間がかかる。
    # イベントループを止めてほかのリクエスト（埋め込み・検索）を待たせないよう、スレッドで実行する
    result = await run_in_threadpool(
        cluster_for_questions,
        embeddings,
        n_clusters=n_clusters,
        seed=request.seed,
    )
    assigned = assign_to_nearest_cluster(embeddings, result.groups, assign_embeddings)
    return QuestionClusteringResponse(
        nClusters=n_clusters,
        seed=request.seed,
        clusters=[
            QuestionCluster(
                label=label,
                memberIds=[request.items[i].id for i in indices],
                assignedIds=[request.assignItems[i].id for i in assigned_indices],
            )
            for label, (indices, assigned_indices) in enumerate(
                zip(result.groups, assigned, strict=True)
            )
        ],
        coordinates=[
            QuestionCoordinate(id=item.id, x=x, y=y)
            for item, (x, y) in zip(request.items, result.coordinates, strict=True)
        ],
    )
