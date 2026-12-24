import express from "express";
import {
  createAdminUser,
  deleteAdminUser,
  getCurrentUser,
  getSetupStatus,
  initializeAdminUser,
  listAdminUsers,
  login,
  updateAdminUser,
} from "../controllers/authController.js";
import { admin, protect } from "../middleware/authMiddleware.js";
import { createJsonParser } from "../middleware/jsonParser.js";
import { rateLimiters } from "../middleware/rateLimiters.js";

const router = express.Router();

router.use(createJsonParser());

router.get("/setup-status", getSetupStatus);
router.post("/login", rateLimiters.login, login);
router.get("/me", protect, getCurrentUser);
router.get("/users", protect, admin, listAdminUsers);
router.post("/users", protect, admin, createAdminUser);
router.put("/users/:id", protect, admin, updateAdminUser);
router.delete("/users/:id", protect, admin, deleteAdminUser);
router.post("/initialize", rateLimiters.login, initializeAdminUser);

export default router;
