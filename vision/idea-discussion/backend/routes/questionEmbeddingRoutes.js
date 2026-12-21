import express from "express";
import {
  clusterQuestion,
  generateQuestionEmbeddings,
  searchQuestion,
} from "../controllers/embeddingController.js";
import { admin, protect } from "../middleware/authMiddleware.js";

const router = express.Router({ mergeParams: true });

router.post("/embeddings/generate", protect, admin, generateQuestionEmbeddings);

router.get("/search", protect, admin, searchQuestion);

router.post("/cluster", protect, admin, clusterQuestion);

export default router;
