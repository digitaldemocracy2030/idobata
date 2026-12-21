// リクエストの本文とクエリに "$" で始まるキーがあれば 400 で断る。
// { "userId": { "$ne": null } } のような値で、照合をすり抜けたり他人のデータを引いたりするのを防ぐ。
const hasOperatorKey = (value, depth = 0) => {
  if (depth > 20 || value === null || typeof value !== "object") {
    return false;
  }
  if (Array.isArray(value)) {
    return value.some((item) => hasOperatorKey(item, depth + 1));
  }
  return Object.keys(value).some(
    (key) => key.startsWith("$") || hasOperatorKey(value[key], depth + 1)
  );
};

export const rejectMongoOperators = (req, res, next) => {
  if (hasOperatorKey(req.body) || hasOperatorKey(req.query)) {
    return res.status(400).json({ error: "Invalid request." });
  }
  next();
};

export { hasOperatorKey };
