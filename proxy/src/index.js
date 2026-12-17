// POST /chat {model, messages, max_tokens} -> Workers AI, returns {text, usage}.
// Local only: the experiment scripts call it under `wrangler dev`.
const MODELS = {
  "llama-3.3-70b": "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
  "gpt-oss-120b": "@cf/openai/gpt-oss-120b",
};

export default {
  async fetch(request, env) {
    if (request.method !== "POST" || new URL(request.url).pathname !== "/chat") {
      return Response.json({ error: "POST /chat only" }, { status: 404 });
    }
    let body;
    try {
      body = await request.json();
    } catch {
      return Response.json({ error: "invalid JSON" }, { status: 400 });
    }
    const model = MODELS[body.model];
    if (!model || !Array.isArray(body.messages)) return Response.json({ error: "unknown model or no messages" }, { status: 400 });
    const input = { messages: body.messages, max_tokens: body.max_tokens || 800, temperature: 0 };
    if (model.includes("gpt-oss")) input.reasoning = { effort: "low" };
    try {
      const out = await env.AI.run(model, input);
      let text = "";
      if (out && Array.isArray(out.choices)) text = out.choices[0].message.content || "";
      else if (out && Array.isArray(out.output)) {
        const msg = out.output.find((o) => o.type === "message");
        text = msg ? msg.content.map((c) => c.text || "").join("") : "";
      } else text = (out && out.response) || "";
      if (typeof text !== "string") text = JSON.stringify(text);
      return Response.json({ text, usage: out && out.usage });
    } catch (err) {
      return Response.json({ error: String((err && err.message) || err) }, { status: 502 });
    }
  },
};
