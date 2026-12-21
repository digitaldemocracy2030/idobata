import express from "express";
import {
  createAdminUser,
  getCurrentUser,
  initializeAdminUser,
  login,
} from "../controllers/authController.js";
import { admin, protect } from "../middleware/authMiddleware.js";
import { createLoginLimiter } from "../middleware/rateLimit.js";

const router = express.Router();

router.post("/login", createLoginLimiter(), login);
router.get("/me", protect, getCurrentUser);
router.post("/users", protect, admin, createAdminUser);
router.post("/initialize", initializeAdminUser);

export default router;
