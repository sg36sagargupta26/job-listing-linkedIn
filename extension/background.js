// Background service worker — handles API calls
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.type === "ANALYZE_JOB") {
    analyzeJob(message.jobDescription, message.cvText, message.cvSkills)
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
async function analyzeJob(jobDescription, cvText, cvSkills) {
  const { deepseekApiKey } = await chrome.storage.sync.get("deepseekApiKey");
  if (!deepseekApiKey) throw new Error("DeepSeek API key not set. Open extension popup to configure.");

  // Deterministic step 1: which CV skills actually appear in the JD?
  // This is pure string matching — identical every run.
  const matchedSkills = matchSkills(cvSkills, jobDescription);

  // Deterministic step 2: the AI only fills qualitative fields and the
  // skills that the job requires but the CV lacks. It does NOT guess a score.
  const prompt = `You are a job fit analyzer. Compare the candidate's CV against the job description.

Return a JSON object with this exact structure (no markdown, no extra text):
{
  "missingSkills": ["<skill required by the job but absent or weak in the CV>", ...],
  "strengths": ["<brief strength>", ...],
  "gaps": ["<brief gap>", ...],
  "summary": "<one-line overall fit assessment>"
}

Rules:
- missingSkills: only skills explicitly asked for in the job description that the candidate does not have. Keep each skill short (1-3 words).
- Do NOT include a match percentage — the system computes it separately.
- Respond with JSON only.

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
      temperature: 0,
      max_tokens: 800
    })
  });

  if (!response.ok) {
    const err = await response.text();
    throw new Error(`DeepSeek API error: ${response.status} — ${err}`);
  }

  const data = await response.json();
  const content = data.choices?.[0]?.message?.content || "";
  const ai = extractJson(content);

  const missingSkills = Array.isArray(ai.missingSkills) ? ai.missingSkills : [];

  // Deterministic score: how many of the job's required skills the candidate
  // has, out of (matched + missing). Same inputs → same number, every time.
  const required = matchedSkills.length + missingSkills.length;
  const matchPercentage = required === 0
    ? (matchedSkills.length ? 100 : 0)
    : Math.round((matchedSkills.length / required) * 100);

  return {
    matchPercentage,
    matchedSkills,
    missingSkills,
    strengths: Array.isArray(ai.strengths) ? ai.strengths : [],
    gaps: Array.isArray(ai.gaps) ? ai.gaps : [],
    summary: ai.summary || "",
  };
}

// ── Deterministic skill matching ──────────────────────────
// Returns CV skills found in the job description text (case-insensitive,
// word-boundary aware so "Java" doesn't match "JavaScript").
function matchSkills(cvSkills, jdText) {
  const skills = Array.isArray(cvSkills) ? cvSkills : [];
  const jd = (jdText || "").toLowerCase();
  const seen = new Set();
  const matched = [];

  for (const raw of skills) {
    const skill = String(raw).trim();
    if (!skill) continue;
    const key = skill.toLowerCase();
    if (seen.has(key)) continue;

    if (phraseInText(jd, key)) {
      seen.add(key);
      matched.push(skill);
    }
  }
  return matched;
}

function phraseInText(jd, phrase) {
  // Full phrase as a word-boundary expression, e.g. "\bspring boot\b"
  if (new RegExp(`\\b${escapeRegex(phrase)}\\b`).test(jd)) return true;

  // Multi-word fallback: every meaningful token appears as its own word
  const tokens = phrase.split(/[^a-z0-9+#.]+/).filter((t) => t.length > 1);
  if (tokens.length > 1) {
    return tokens.every((t) => new RegExp(`\\b${escapeRegex(t)}\\b`).test(jd));
  }
  return false;
}

function escapeRegex(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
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
