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

dotenv.config();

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
