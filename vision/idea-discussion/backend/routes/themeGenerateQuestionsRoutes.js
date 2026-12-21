import express from "express";
import { triggerQuestionGenerationByTheme } from "../controllers/adminController.js";
import { admin, protect } from "../middleware/authMiddleware.js";

const router = express.Router({ mergeParams: true });

router.post("/", protect, admin, triggerQuestionGenerationByTheme);

export default router;
