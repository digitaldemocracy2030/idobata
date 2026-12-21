import express from "express";
import {
  clusterTheme,
  generateThemeEmbeddings,
  searchTheme,
} from "../controllers/embeddingController.js";
import { admin, protect } from "../middleware/authMiddleware.js";

const router = express.Router({ mergeParams: true });

router.post("/embeddings/generate", protect, admin, generateThemeEmbeddings);

router.get("/search", protect, admin, searchTheme);

router.post("/cluster", protect, admin, clusterTheme);

export default router;
