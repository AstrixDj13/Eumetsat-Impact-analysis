import { OpenAI } from "openai";
import Anthropic from "@anthropic-ai/sdk";

export async function handleOpenAIChat(openai, mcpClient, message, history, systemInstruction) {
  // 1. Get MCP Tools and convert to OpenAI format
  const mcpToolsRes = await mcpClient.listTools();
  const tools = mcpToolsRes.tools.map((t) => ({
    type: "function",
    function: {
      name: t.name,
      description: t.description,
      parameters: t.inputSchema,
    },
  }));

  // 2. Format history for OpenAI
  const messages = [
    { role: "system", content: systemInstruction },
  ];

  for (const msg of history) {
    if (msg.role === 'user') {
      messages.push({ role: 'user', content: msg.parts.map(p => p.text).join(' ') });
    } else if (msg.role === 'model') {
      messages.push({ role: 'assistant', content: msg.parts.map(p => p.text).join(' ') });
    }
  }
  messages.push({ role: "user", content: message });

  // 3. Call OpenAI
  let response = await openai.chat.completions.create({
    model: "gpt-4o-mini",
    messages,
    tools: tools.length > 0 ? tools : undefined,
  });

  // 4. Handle tool calls
  while (response.choices[0].message.tool_calls && response.choices[0].message.tool_calls.length > 0) {
    const responseMessage = response.choices[0].message;
    messages.push(responseMessage);

    for (const toolCall of responseMessage.tool_calls) {
      const functionName = toolCall.function.name;
      const functionArgs = JSON.parse(toolCall.function.arguments);

      try {
        const toolResult = await mcpClient.callTool({
          name: functionName,
          arguments: functionArgs
        });

        let content = "Tool executed successfully.";
        if (toolResult && toolResult.content && toolResult.content.length > 0) {
          content = toolResult.content[0].text;
        }

        messages.push({
          tool_call_id: toolCall.id,
          role: "tool",
          name: functionName,
          content: content,
        });
      } catch (err) {
        messages.push({
          tool_call_id: toolCall.id,
          role: "tool",
          name: functionName,
          content: `Error: ${err.message}`,
        });
      }
    }

    // Call again with tool results
    response = await openai.chat.completions.create({
      model: "gpt-4o-mini",
      messages,
      tools: tools.length > 0 ? tools : undefined,
    });
  }

  return response.choices[0].message.content;
}

export async function handleAnthropicChat(anthropic, mcpClient, message, history, systemInstruction) {
  // 1. Get MCP Tools and convert to Anthropic format
  const mcpToolsRes = await mcpClient.listTools();
  const tools = mcpToolsRes.tools.map((t) => ({
    name: t.name,
    description: t.description,
    input_schema: t.inputSchema,
  }));

  // 2. Format history for Anthropic
  const messages = [];
  for (const msg of history) {
    if (msg.role === 'user') {
      messages.push({ role: 'user', content: msg.parts.map(p => p.text).join(' ') });
    } else if (msg.role === 'model') {
      messages.push({ role: 'assistant', content: msg.parts.map(p => p.text).join(' ') });
    }
  }
  messages.push({ role: "user", content: message });

  // 3. Call Anthropic
  let response = await anthropic.messages.create({
    model: "claude-haiku-4-5-20251001",
    system: systemInstruction,
    max_tokens: 1024,
    messages,
    tools: tools.length > 0 ? tools : undefined,
  });

  // 4. Handle tool calls
  while (response.stop_reason === "tool_use") {
    messages.push({
      role: "assistant",
      content: response.content
    });

    const toolUseBlocks = response.content.filter(b => b.type === 'tool_use');
    const toolResults = [];

    for (const toolCall of toolUseBlocks) {
      try {
        const result = await mcpClient.callTool({
          name: toolCall.name,
          arguments: toolCall.input
        });

        let content = "Tool executed successfully.";
        if (result && result.content && result.content.length > 0) {
          content = result.content[0].text;
        }

        toolResults.push({
          type: "tool_result",
          tool_use_id: toolCall.id,
          content: content
        });
      } catch (err) {
        toolResults.push({
          type: "tool_result",
          tool_use_id: toolCall.id,
          content: `Error: ${err.message}`,
          is_error: true
        });
      }
    }

    messages.push({
      role: "user",
      content: toolResults
    });

    response = await anthropic.messages.create({
      model: "claude-haiku-4-5-20251001",
      system: systemInstruction,
      max_tokens: 1024,
      messages,
      tools: tools.length > 0 ? tools : undefined,
    });
  }

  // Anthropic's final response content is an array of text blocks
  const textBlock = response.content.find(b => b.type === 'text');
  return textBlock ? textBlock.text : "";
}
