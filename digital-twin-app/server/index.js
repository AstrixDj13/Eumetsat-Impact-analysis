import express from "express";
import cors from "cors";
import dotenv from "dotenv";
import { GoogleGenAI, mcpToTool } from "@google/genai";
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

// Initialize Gemini API
const ai = new GoogleGenAI({});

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
    const { message, history = [] } = req.body;

    if (!mcpClient) {
      return res.status(500).json({ error: "MCP not initialized yet" });
    }

    // Create a new chat session for this request
    const chat = ai.chats.create({
      model: "gemini-2.5-flash",
      config: {
        systemInstruction: "You are an AI assistant integrated into a Digital Twin app for EUMETSAT Impact Analysis, specifically for Storm Eowyn. You have access to backend data via tools.",
        tools: [
          mcpToTool(mcpClient)
        ],
      }
    });

    // Send message (mcpToTool automatically handles function calling)
    const response = await chat.sendMessage({ message });

    res.json({ text: response.text });
  } catch (error) {
    console.error("Chat error:", error);
    res.status(500).json({ error: error.message || "Failed to generate response" });
  }
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`Server is running on port ${PORT}`);
});
