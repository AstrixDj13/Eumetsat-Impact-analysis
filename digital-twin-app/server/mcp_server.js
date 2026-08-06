import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import fs from "fs/promises";
import path from "path";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const publicDir = path.join(__dirname, "..", "public");

const server = new Server(
  {
    name: "digital-twin-mcp",
    version: "1.0.0",
  },
  {
    capabilities: {
      tools: {},
    },
  }
);

server.setRequestHandler(ListToolsRequestSchema, async () => {
  return {
    tools: [
      {
        name: "get_esb_outages",
        description: "Get the ESB power outage data for Storm Eowyn",
        inputSchema: {
          type: "object",
          properties: {},
          required: [],
        },
      },
      {
        name: "get_social_power",
        description: "Get the social sensing power impact time-series data",
        inputSchema: {
          type: "object",
          properties: {},
          required: [],
        },
      },
      {
        name: "get_social_geo",
        description: "Get the full geographic social sensing data (GeoJSON) with coordinates, impact types, text excerpts, and building exposure",
        inputSchema: {
          type: "object",
          properties: {},
          required: [],
        },
      },
      {
        name: "get_app_info",
        description: "Get the README and general information about the Digital Twin app",
        inputSchema: {
          type: "object",
          properties: {},
          required: [],
        },
      }
    ],
  };
});

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  if (request.params.name === "get_esb_outages") {
    try {
      const data = await fs.readFile(path.join(publicDir, "esb_outage.json"), "utf8");
      return {
        content: [{ type: "text", text: data }],
      };
    } catch (e) {
      return { content: [{ type: "text", text: `Error: ${e.message}` }] };
    }
  }

  if (request.params.name === "get_social_power") {
    try {
      const data = await fs.readFile(path.join(publicDir, "social_power.json"), "utf8");
      return {
        content: [{ type: "text", text: data }],
      };
    } catch (e) {
      return { content: [{ type: "text", text: `Error: ${e.message}` }] };
    }
  }

  if (request.params.name === "get_social_geo") {
    try {
      const data = await fs.readFile(path.join(publicDir, "storm_eowyn_digital_twin.geojson"), "utf8");
      return {
        content: [{ type: "text", text: data }],
      };
    } catch (e) {
      return { content: [{ type: "text", text: `Error: ${e.message}` }] };
    }
  }

  if (request.params.name === "get_app_info") {
    try {
      const data = await fs.readFile(path.join(__dirname, "..", "README_TWIN.md"), "utf8");
      return {
        content: [{ type: "text", text: data }],
      };
    } catch (e) {
      return { content: [{ type: "text", text: `Error: ${e.message}` }] };
    }
  }

  throw new Error(`Tool not found: ${request.params.name}`);
});

async function run() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error("Digital Twin MCP Server running on stdio");
}

run().catch(console.error);
