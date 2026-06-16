import { Router } from "express";
import { readFile, writeFile, unlink, readdir } from "fs/promises";
import { join } from "path";
import { existsSync } from "fs";
import { fileURLToPath } from "url";
import { dirname } from "path";
import matter from "gray-matter";

const __dirname = dirname(fileURLToPath(import.meta.url));
export const SKILLS_DIR = join(__dirname, "..", "..", "skills");

export interface SkillMeta {
  slug: string;
  name: string;
  description: string;
}

export interface Skill extends SkillMeta {
  content: string;
}

function slugToPath(slug: string): string {
  // Validate slug: only alphanumeric, dashes, underscores
  if (!/^[a-zA-Z0-9_-]+$/.test(slug)) {
    throw new Error(`Invalid skill slug: ${slug}`);
  }
  return join(SKILLS_DIR, `${slug}.md`);
}

async function readSkill(slug: string): Promise<Skill | null> {
  const path = slugToPath(slug);
  if (!existsSync(path)) return null;
  const raw = await readFile(path, "utf8");
  const parsed = matter(raw);
  const fm = parsed.data as { name?: string; description?: string };
  return {
    slug,
    name: typeof fm.name === "string" ? fm.name : slug,
    description: typeof fm.description === "string" ? fm.description : "",
    content: parsed.content.trim(),
  };
}

function serializeSkill(name: string, description: string, content: string): string {
  const frontmatter = matter.stringify("", { name, description }).trimEnd();
  return frontmatter + "\n\n" + content.trim() + "\n";
}

export async function listSkillMeta(): Promise<SkillMeta[]> {
  if (!existsSync(SKILLS_DIR)) return [];
  const files = await readdir(SKILLS_DIR).catch(() => [] as string[]);
  const skills: SkillMeta[] = [];
  for (const file of files.filter((f) => f.endsWith(".md"))) {
    const slug = file.slice(0, -3);
    try {
      const raw = await readFile(join(SKILLS_DIR, file), "utf8");
      const parsed = matter(raw);
      const fm = parsed.data as { name?: string; description?: string };
      skills.push({
        slug,
        name: typeof fm.name === "string" ? fm.name : slug,
        description: typeof fm.description === "string" ? fm.description : "",
      });
    } catch { /* skip unreadable */ }
  }
  return skills;
}

export const skillsRouter = Router();

// List all skills (metadata only)
skillsRouter.get("/", async (_req, res) => {
  console.log(`[api-skills] GET /api/skills`);
  try {
    const skills = await listSkillMeta();
    res.json(skills);
  } catch (err) {
    console.error(`[api-skills] Failed to list skills:`, err);
    res.status(500).json({ error: String(err) });
  }
});

// Create a new skill
skillsRouter.post("/", async (req, res) => {
  console.log(`[api-skills] POST /api/skills`);
  try {
    const { slug, name, description, content } = req.body as {
      slug?: string;
      name?: string;
      description?: string;
      content?: string;
    };
    if (!slug || !name) {
      res.status(400).json({ error: "slug and name are required" });
      return;
    }
    const path = slugToPath(slug);
    if (existsSync(path)) {
      res.status(409).json({ error: `Skill '${slug}' already exists` });
      return;
    }
    const raw = serializeSkill(name, description ?? "", content ?? "");
    await writeFile(path, raw, "utf8");
    console.log(`[api-skills] Skill '${slug}' created`);
    res.status(201).json({ slug, name, description: description ?? "", content: content ?? "" });
  } catch (err) {
    console.error(`[api-skills] Failed to create skill:`, err);
    res.status(400).json({ error: String(err) });
  }
});

// Get a skill
skillsRouter.get("/:slug", async (req, res) => {
  console.log(`[api-skills] GET /api/skills/${req.params.slug}`);
  try {
    const skill = await readSkill(req.params.slug);
    if (!skill) {
      res.status(404).json({ error: "Skill not found" });
      return;
    }
    res.json(skill);
  } catch (err) {
    console.error(`[api-skills] Failed to get skill:`, err);
    res.status(400).json({ error: String(err) });
  }
});

// Update a skill
skillsRouter.put("/:slug", async (req, res) => {
  console.log(`[api-skills] PUT /api/skills/${req.params.slug}`);
  try {
    const slug = req.params.slug;
    const path = slugToPath(slug);
    if (!existsSync(path)) {
      res.status(404).json({ error: "Skill not found" });
      return;
    }
    const current = await readSkill(slug);
    if (!current) {
      res.status(404).json({ error: "Skill not found" });
      return;
    }
    const { name, description, content } = req.body as {
      name?: string;
      description?: string;
      content?: string;
    };
    const updated: Skill = {
      slug,
      name: name ?? current.name,
      description: description ?? current.description,
      content: content ?? current.content,
    };
    const raw = serializeSkill(updated.name, updated.description, updated.content);
    await writeFile(path, raw, "utf8");
    console.log(`[api-skills] Skill '${slug}' updated`);
    res.json(updated);
  } catch (err) {
    console.error(`[api-skills] Failed to update skill:`, err);
    res.status(400).json({ error: String(err) });
  }
});

// Delete a skill
skillsRouter.delete("/:slug", async (req, res) => {
  console.log(`[api-skills] DELETE /api/skills/${req.params.slug}`);
  try {
    const path = slugToPath(req.params.slug);
    if (!existsSync(path)) {
      res.status(404).json({ error: "Skill not found" });
      return;
    }
    await unlink(path);
    console.log(`[api-skills] Skill '${req.params.slug}' deleted`);
    res.json({ ok: true });
  } catch (err) {
    console.error(`[api-skills] Failed to delete skill:`, err);
    res.status(400).json({ error: String(err) });
  }
});
