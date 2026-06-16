import { Router } from "express";
import { readFile, writeFile, readdir } from "fs/promises";
import { join, basename } from "path";
import { fileURLToPath } from "url";
import { dirname } from "path";

const __dirname = dirname(fileURLToPath(import.meta.url));
const PROMPTS_DIR = join(__dirname, "..", "..", "config", "agents");

export const promptsRouter = Router();

promptsRouter.get("/:name", async (req, res) => {
  console.log(`[api-prompts] GET /api/prompts/${req.params.name}`);
  try {
    const content = await readFile(join(PROMPTS_DIR, `${req.params.name}.md`), "utf8");
    res.json({ name: req.params.name, content });
  } catch (err) {
    console.warn(`[api-prompts] Prompt ${req.params.name} not found`);
    res.status(404).json({ error: "Prompt not found" });
  }
});

promptsRouter.put("/:name", async (req, res) => {
  console.log(`[api-prompts] PUT /api/prompts/${req.params.name}`);
  try {
    const { content } = req.body as { content: string };
    if (typeof content !== "string") {
      console.warn(`[api-prompts] Missing content in request`);
      res.status(400).json({ error: "content is required" });
      return;
    }
    await writeFile(join(PROMPTS_DIR, `${req.params.name}.md`), content, "utf8");
    console.log(`[api-prompts] Prompt ${req.params.name} updated successfully`);
    res.json({ ok: true });
  } catch (err) {
    console.error(`[api-prompts] Failed to update prompt ${req.params.name}:`, err);
    res.status(500).json({ error: String(err) });
  }
});

promptsRouter.get("/", async (_req, res) => {
  console.log(`[api-prompts] GET /api/prompts`);
  try {
    const files = await readdir(PROMPTS_DIR).catch(() => [] as string[]);
    const names = files.filter((f) => f.endsWith(".md")).map((f) => basename(f, ".md"));
    res.json(names);
  } catch (err) {
    console.error(`[api-prompts] Failed to list prompts:`, err);
    res.status(500).json({ error: String(err) });
  }
});
