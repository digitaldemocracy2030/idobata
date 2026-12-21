import express from "express";
import { importGenericDataByTheme } from "../controllers/importController.js";
import { admin, protect } from "../middleware/authMiddleware.js";

const router = express.Router({ mergeParams: true });

router.post("/generic", protect, admin, importGenericDataByTheme);

export default router;
