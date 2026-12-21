import axios, { AxiosError } from "axios";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  clusterVectors,
  generateEmbeddings,
  generateTransientEmbedding,
  searchVectors,
} from "./embeddingService.js";

const originalKey = process.env.PYTHON_SERVICE_API_KEY;

describe("embeddingService", () => {
  let postSpy;

  beforeEach(() => {
    process.env.PYTHON_SERVICE_API_KEY = "test-service-key";
    postSpy = vi
      .spyOn(axios, "post")
      .mockResolvedValue({ data: { embedding: [0.1, 0.2] } });
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
    if (originalKey === undefined) {
      // biome-ignore lint/performance/noDelete: env の値を未設定に戻すには delete が要る
      delete process.env.PYTHON_SERVICE_API_KEY;
    } else {
      process.env.PYTHON_SERVICE_API_KEY = originalKey;
    }
  });

  const calls = [
    ["generateEmbeddings", () => generateEmbeddings([])],
    ["generateTransientEmbedding", () => generateTransientEmbedding("text")],
    ["searchVectors", () => searchVectors([0.1], { topicId: "t" })],
    ["clusterVectors", () => clusterVectors({ topicId: "t" })],
  ];

  it.each(calls)("%s sends x-service-key", async (_name, call) => {
    await call();

    expect(postSpy).toHaveBeenCalledTimes(1);
    const config = postSpy.mock.calls[0][2];
    expect(config.headers["x-service-key"]).toBe("test-service-key");
  });

  it("does not send the header when PYTHON_SERVICE_API_KEY is not set", async () => {
    // biome-ignore lint/performance/noDelete: env の値を未設定にするには delete が要る
    delete process.env.PYTHON_SERVICE_API_KEY;

    await generateEmbeddings([]);

    const config = postSpy.mock.calls[0][2];
    expect(config.headers["x-service-key"]).toBeUndefined();
  });

  it("does not leak the key in the thrown error or the log", async () => {
    const axiosError = new AxiosError(
      "Request failed with status code 401",
      "ERR_BAD_REQUEST",
      { headers: { "x-service-key": "test-service-key" } },
      null,
      { status: 401, data: {}, headers: {}, config: {}, statusText: "" }
    );
    postSpy.mockRejectedValue(axiosError);

    const error = await searchVectors([0.1], { topicId: "t" }).catch((e) => e);

    expect(error).toBeInstanceOf(Error);
    expect(error.message).toContain("status 401");
    expect(JSON.stringify(error)).not.toContain("test-service-key");
    expect(error.config).toBeUndefined();
    for (const args of console.error.mock.calls) {
      expect(JSON.stringify(args)).not.toContain("test-service-key");
    }
  });
});
