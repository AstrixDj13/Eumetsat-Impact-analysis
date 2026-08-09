import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import fs from "fs/promises";
import path from "path";
import { fileURLToPath } from "url";
import pkg from "pg";
import dotenv from "dotenv";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const dataDir = path.join(__dirname, "..", "data");

dotenv.config({ path: path.join(__dirname, '..', '.env') });
const { Pool } = pkg;
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: { rejectUnauthorized: false }
});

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
        description: "Get the geographic social sensing data summary with locations, impact types, text excerpts, and building exposure",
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
      const res = await pool.query("SELECT esb_outage_data FROM storm_metadata WHERE storm_id = 'eowyn'");
      return {
        content: [{ type: "text", text: JSON.stringify(res.rows[0]?.esb_outage_data || []) }],
      };
    } catch (e) {
      return { content: [{ type: "text", text: `Error: ${e.message}` }] };
    }
  }

  if (request.params.name === "get_social_power") {
    try {
      const res = await pool.query("SELECT social_power_data FROM storm_metadata WHERE storm_id = 'eowyn'");
      return {
        content: [{ type: "text", text: JSON.stringify(res.rows[0]?.social_power_data || []) }],
      };
    } catch (e) {
      return { content: [{ type: "text", text: `Error: ${e.message}` }] };
    }
  }

  if (request.params.name === "get_social_geo") {
    try {
      const result = await pool.query(`
        SELECT properties->>'location' as location,
               properties->>'primary_impact' as impact,
               properties->>'text_excerpt' as text,
               properties->>'buildings_500m' as exposure,
               ST_X(geom) as lon,
               ST_Y(geom) as lat
        FROM social_impacts
        WHERE storm_id = 'eowyn'
      `);
      
      const summary = result.rows.map(r => {
        const cleanText = (r.text || "").replace(/\n/g, ' ');
        const truncText = cleanText.length > 150 ? cleanText.substring(0, 150) + '...' : cleanText;
        return `Location: ${r.location || 'Unknown'} [${Number(r.lat).toFixed(4)}, ${Number(r.lon).toFixed(4)}] | Impact: ${r.impact} | Exposure: ${r.exposure} | Text: "${truncText}"`;
      }).join('\n');

      return {
        content: [{ type: "text", text: summary }],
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
