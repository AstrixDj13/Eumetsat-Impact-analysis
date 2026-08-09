import express from "express";
import cors from "cors";
import dotenv from "dotenv";
import { GoogleGenAI, mcpToTool } from "@google/genai";
import { OpenAI } from "openai";
import Anthropic from "@anthropic-ai/sdk";
import { handleOpenAIChat, handleAnthropicChat } from "./llm_adapters.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import path from "path";
import { fileURLToPath } from "url";
import pkg from "pg";

dotenv.config();

const { Pool } = pkg;
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: { rejectUnauthorized: false }
});

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
app.use(cors());
app.use(express.json());

// Initialize APIs
const ai = new GoogleGenAI({});
const openai = process.env.OPENAI_API_KEY ? new OpenAI({ apiKey: process.env.OPENAI_API_KEY }) : null;
const anthropic = process.env.ANTHROPIC_API_KEY ? new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY }) : null;

let mcpClient = null;

async function setupMcpClient() {
  console.log("Starting MCP Client...");
  const transport = new StdioClientTransport({
    command: "node",
    args: [path.join(__dirname, "mcp_server.js")],
    env: process.env
  });

  mcpClient = new Client(
    {
      name: "digital-twin-client",
      version: "1.0.0",
    },
    {
      capabilities: {},
    }
  );

  await mcpClient.connect(transport);
  console.log("MCP Client connected to MCP Server.");
}

setupMcpClient().catch(console.error);

app.get("/api/health", async (req, res) => {
  try {
    if (!process.env.DATABASE_URL) {
      return res.status(500).json({ status: "error", message: "DATABASE_URL is missing in environment variables!" });
    }
    await pool.query('SELECT 1');
    res.json({ status: "ok", message: "Connected to Neon database successfully!" });
  } catch (err) {
    res.status(500).json({ status: "error", message: err.message });
  }
});

app.get("/api/test-geo", async (req, res) => {
  try {
    if (!mcpClient) return res.status(500).json({ error: "MCP not initialized" });
    const result = await mcpClient.callTool({ name: "get_social_geo", arguments: {} });
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message, stack: err.stack });
  }
});

app.get("/api/storms/:id/metadata", async (req, res) => {
  try {
    const result = await pool.query('SELECT * FROM storm_metadata WHERE storm_id = $1', [req.params.id]);
    if (result.rows.length === 0) return res.status(404).json({ error: "Not found" });
    res.json(result.rows[0]);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Database error" });
  }
});

app.get("/api/storms/:id/social-impacts", async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT jsonb_build_object(
        'type',     'FeatureCollection',
        'features', jsonb_agg(features.feature)
      ) as geojson
      FROM (
        SELECT jsonb_build_object(
          'type',       'Feature',
          'id',         id,
          'geometry',   ST_AsGeoJSON(geom)::jsonb,
          'properties', properties
        ) as feature
        FROM social_impacts
        WHERE storm_id = $1
      ) features;
    `, [req.params.id]);
    res.json(result.rows[0]?.geojson || { type: 'FeatureCollection', features: [] });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Database error" });
  }
});

app.get("/api/storms/:id/buildings", async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT jsonb_build_object(
        'type',     'FeatureCollection',
        'features', jsonb_agg(features.feature)
      ) as geojson
      FROM (
        SELECT jsonb_build_object(
          'type',       'Feature',
          'geometry',   ST_AsGeoJSON(geom)::jsonb,
          'properties', properties
        ) as feature
        FROM buildings
        WHERE storm_id = $1
      ) features;
    `, [req.params.id]);
    res.json(result.rows[0]?.geojson || { type: 'FeatureCollection', features: [] });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Database error" });
  }
});

app.get("/api/assets/json/:id", async (req, res) => {
  try {
    const result = await pool.query('SELECT data FROM static_json WHERE id = $1', [req.params.id]);
    if (result.rows.length === 0) return res.status(404).json({ error: "Asset not found" });
    res.json(result.rows[0].data);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Database error" });
  }
});

app.post("/api/chat", async (req, res) => {
  try {
    const { message, history = [], provider = 'gemini' } = req.body;

    if (!mcpClient) {
      return res.status(500).json({ error: "MCP not initialized yet" });
    }

    const systemInstruction = "You are an AI assistant integrated into a Digital Twin app for EUMETSAT Impact Analysis, specifically for Storm Eowyn. You have access to backend data via tools.";

    let responseText = "";

    if (provider === 'openai') {
      if (!openai) throw new Error("OpenAI API key not configured");
      responseText = await handleOpenAIChat(openai, mcpClient, message, history, systemInstruction);
    } else if (provider === 'anthropic') {
      if (!anthropic) throw new Error("Anthropic API key not configured");
      responseText = await handleAnthropicChat(anthropic, mcpClient, message, history, systemInstruction);
    } else {
      // Default to Gemini
      const chat = ai.chats.create({
        model: "gemini-2.5-flash",
        config: {
          systemInstruction,
          tools: [
            mcpToTool(mcpClient)
          ],
        }
      });
      const response = await chat.sendMessage({ message });
      responseText = response.text;
    }

    res.json({ text: responseText });
  } catch (error) {
    console.error("Chat error:", error);
    res.status(500).json({ error: error.message || "Failed to generate response" });
  }
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`Server is running on port ${PORT}`);
});
