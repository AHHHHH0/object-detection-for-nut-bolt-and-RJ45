const fs = require("fs");
const path = require("path");

module.exports = function handler(req, res) {

  if (req.method !== "GET" && req.method !== "HEAD") {
    res.setHeader("Allow", "GET, HEAD");
    return res.status(405).json({ error: "Method not allowed" });
  }

  try {
    const modelsPath = path.join(process.cwd(), "models.json");
    const raw = fs.readFileSync(modelsPath, "utf8");
    const models = JSON.parse(raw);


    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.setHeader("Cache-Control", "no-store");

    if (req.method === "HEAD") {
      return res.status(200).end();
    }
    return res.status(200).json(models);
  } catch (err) {
    return res.status(500).json({
      error: "Failed to load models.json",
      details: err.message
    });
  }
};
