// Background service worker — handles API calls
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.type === "ANALYZE_JOB") {
    analyzeJob(message.jobDescription, message.cvText)
      .then(result => sendResponse({ success: true, data: result }))
      .catch(err => sendResponse({ success: false, error: err.message }));
    return true; // keep channel open for async
  }

  if (message.type === "SAVE_TO_SHEET") {
    saveToSheet(message.jobData)
      .then(result => sendResponse({ success: true, data: result }))
      .catch(err => sendResponse({ success: false, error: err.message }));
    return true;
  }
});

// ── DeepSeek API ──────────────────────────────────────────
async function analyzeJob(jobDescription, cvText) {
  const { deepseekApiKey } = await chrome.storage.sync.get("deepseekApiKey");
  if (!deepseekApiKey) throw new Error("DeepSeek API key not set. Open extension popup to configure.");

  const prompt = `You are a job fit analyzer. Compare the candidate's CV against the job description.
Return a JSON object with this exact structure (no markdown, no extra text):
{
  "matchPercentage": <number 0-100>,
  "matchedSkills": ["<skill1>", "<skill2>", ...],
  "missingSkills": ["<skill1>", "<skill2>", ...],
  "strengths": ["<brief strength>", ...],
  "gaps": ["<brief gap>", ...],
  "summary": "<one-line overall fit assessment>"
}

─── CANDIDATE CV ───
${cvText}

─── JOB DESCRIPTION ───
${jobDescription}`;

  const response = await fetch("https://api.deepseek.com/v1/chat/completions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": `Bearer ${deepseekApiKey}`
    },
    body: JSON.stringify({
      model: "deepseek-chat",
      messages: [{ role: "user", content: prompt }],
      temperature: 0.2,
      max_tokens: 800
    })
  });

  if (!response.ok) {
    const err = await response.text();
    throw new Error(`DeepSeek API error: ${response.status} — ${err}`);
  }

  const data = await response.json();
  const content = data.choices?.[0]?.message?.content || "";

  return extractJson(content);
}

// ── Robust JSON extraction from AI output ─────────────────
function extractJson(content) {
  if (!content) throw new Error("Empty AI response");

  // 1. Strip markdown code fences: ```json ... ``` or ``` ... ```
  let text = content
    .replace(/```(?:json)?\s*/gi, "")
    .replace(/```/g, "")
    .trim();

  // 2. Find the outermost JSON object using balanced braces
  const start = text.indexOf("{");
  if (start === -1) throw new Error("No JSON object found in AI response");

  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (escaped) { escaped = false; }
      else if (ch === "\\") { escaped = true; }
      else if (ch === '"') { inString = false; }
      continue;
    }
    if (ch === '"') { inString = true; }
    else if (ch === "{") { depth++; }
    else if (ch === "}") {
      depth--;
      if (depth === 0) {
        const candidate = text.slice(start, i + 1);
        return JSON.parse(candidate);
      }
    }
  }

  throw new Error("Unbalanced JSON in AI response");
}

// ── Google Sheets via Apps Script ──────────────────────────
async function saveToSheet(jobData) {
  const { sheetsWebAppUrl } = await chrome.storage.sync.get("sheetsWebAppUrl");
  if (!sheetsWebAppUrl) throw new Error("Google Sheets URL not set. Open extension popup to configure.");

  console.log("[JobMatcher] Saving to sheet:", sheetsWebAppUrl.substring(0, 50) + "...");

  try {
    const response = await fetch(sheetsWebAppUrl, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify(jobData)
    });

    console.log("[JobMatcher] Sheet response status:", response.status);

    const text = await response.text();
    console.log("[JobMatcher] Sheet response body:", text.substring(0, 200));

    if (!response.ok) {
      throw new Error(`Sheet error: ${response.status} — ${text}`);
    }

    // Try JSON parse, fallback to text
    try {
      return JSON.parse(text);
    } catch {
      return { success: true, raw: text };
    }
  } catch (err) {
    console.error("[JobMatcher] Sheet save failed:", err);
    throw err;
  }
}
