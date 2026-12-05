// Background service worker — handles API calls
// Clean up stale data from the removed auto-discovery feature.
chrome.storage.local.remove("skillDiscovery");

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

  // Fully deterministic skill gap — no AI involved.
  const { matchedSkills, missingSkills } = computeSkillGap(cvSkills, jobDescription);

  // The AI scores qualitative dimensions (with a fixed rubric) and fills
  // commentary. Skill lists stay deterministic; the final score is a
  // weighted combination computed here (not guessed by the AI).
  const prompt = `You are a job fit analyzer. Compare the candidate's CV against the job description.

Score FOUR dimensions, each an integer 0-100:

1. skillsScore — how well the candidate's skills cover the job's requirements.
   - Weight CORE/required skills far more than nice-to-haves.
   - Missing a core skill (e.g. the primary language) lowers this a lot; missing a nice-to-have lowers it only a little.
   - Depth matters: many years in a required skill = strongly covered; brief exposure = weak.

2. experienceScore — how closely the candidate's work experience matches the role.
   - Consider years of experience, project scale, domain, the specific responsibilities, and seniority/level fit (e.g. a Tech Lead candidate for a junior or staff role).
   - Deep, directly-relevant experience at the right level = high; thin, unrelated, or mismatched-level experience = low.

3. domainScore — how well the candidate's industry/domain background matches the job.
   - The candidate's background is banking (Barclays) and government data platforms (Punjab welfare schemes).
   - Same or adjacent domain (fintech, govtech, data platforms) = high; unrelated domain (e.g. e-commerce, gaming) = low.

4. scopeScore — how well the candidate's scale/impact matches the role.
   - The candidate has worked on large-scale systems (6.6 crore records, 2.8 crore deduped identities, 2FA for a major bank).
   - A role needing large-scale/high-throughput work = high; a small internal tool = lower (overqualified) but still moderate.

Return a JSON object with this exact structure (no markdown, no extra text):
{
  "skillsScore": <integer 0-100>,
  "experienceScore": <integer 0-100>,
  "domainScore": <integer 0-100>,
  "scopeScore": <integer 0-100>,
  "strengths": ["<brief strength>", ...],
  "gaps": ["<brief gap>", ...],
  "summary": "<one-line overall fit assessment>"
}

Rules:
- strengths: 2-4 short, specific things the candidate brings to THIS job.
- gaps: 2-4 short, specific things the candidate lacks for THIS job.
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

  // Deterministic skill coverage (all skills weighted equally — used only as
  // a fallback if the AI returns a bad number for skillsScore).
  const required = matchedSkills.length + missingSkills.length;
  const skillCoverage = required === 0 ? 100 : Math.round((matchedSkills.length / required) * 100);

  // Clamp AI sub-scores to 0-100 integers, with sensible fallbacks.
  const clamp = (v, fallback) => {
    const n = Number(v);
    if (!Number.isFinite(n)) return fallback;
    return Math.max(0, Math.min(100, Math.round(n)));
  };
  const skillsScore = clamp(ai.skillsScore, skillCoverage);
  const experienceScore = clamp(ai.experienceScore, 70);
  const domainScore = clamp(ai.domainScore, 70);
  const scopeScore = clamp(ai.scopeScore, 70);

  // Fixed weights — same inputs → same score, every time.
  const matchPercentage = Math.round(
    skillsScore * 0.40 + experienceScore * 0.30 + domainScore * 0.15 + scopeScore * 0.15
  );

  return {
    matchPercentage,
    matchedSkills,
    missingSkills,
    strengths: Array.isArray(ai.strengths) ? ai.strengths : [],
    gaps: Array.isArray(ai.gaps) ? ai.gaps : [],
    summary: ai.summary || "",
  };
}

// ── Deterministic skill gap (dictionary-based) ────────────
// Extend this list to recognize more skills. Each entry has a canonical
// display name and a list of aliases matched against the text.
const SKILL_DICTIONARY = [
  // Languages
  { name: "Java", aliases: ["java"] },
  { name: "Python", aliases: ["python"] },
  { name: "JavaScript", aliases: ["javascript"] },
  { name: "TypeScript", aliases: ["typescript"] },
  { name: "Go", aliases: ["golang"] },
  { name: "C++", aliases: ["c++", "cpp"] },
  { name: "C#", aliases: ["c#", "csharp"] },
  { name: "Ruby", aliases: ["ruby"] },
  { name: "PHP", aliases: ["php"] },
  { name: "Kotlin", aliases: ["kotlin"] },
  { name: "Scala", aliases: ["scala"] },
  { name: "Rust", aliases: ["rust"] },
  { name: "SQL", aliases: ["sql"] },
  // Backend
  { name: "Spring", aliases: ["spring", "spring boot", "spring mvc", "spring security", "spring data", "spring data jpa"] },
  { name: "Hibernate", aliases: ["hibernate"] },
  { name: "Node.js", aliases: ["node.js", "nodejs", "node js", "node"] },
  { name: "Microservices", aliases: ["microservices", "microservice", "micro-services"] },
  { name: "REST", aliases: ["restful", "rest api", "rest apis"] },
  { name: "GraphQL", aliases: ["graphql"] },
  { name: "gRPC", aliases: ["grpc"] },
  // Frontend
  { name: "React", aliases: ["react", "react.js", "reactjs"] },
  { name: "Angular", aliases: ["angular", "angularjs"] },
  { name: "Vue", aliases: ["vue", "vue.js", "vuejs"] },
  // Data / messaging
  { name: "dbt", aliases: ["dbt"] },
  { name: "Airflow", aliases: ["airflow"] },
  { name: "Spark", aliases: ["spark", "pyspark"] },
  { name: "Hadoop", aliases: ["hadoop"] },
  { name: "Kafka", aliases: ["kafka"] },
  { name: "RabbitMQ", aliases: ["rabbitmq", "rabbit mq"] },
  { name: "PostgreSQL", aliases: ["postgresql", "postgres"] },
  { name: "MySQL", aliases: ["mysql"] },
  { name: "Redis", aliases: ["redis"] },
  { name: "MongoDB", aliases: ["mongodb", "mongo"] },
  { name: "ClickHouse", aliases: ["clickhouse"] },
  { name: "Snowflake", aliases: ["snowflake"] },
  { name: "BigQuery", aliases: ["bigquery", "big query"] },
  { name: "Elasticsearch", aliases: ["elasticsearch", "elastic search"] },
  // Cloud / DevOps
  { name: "AWS", aliases: ["aws", "amazon web services"] },
  { name: "Azure", aliases: ["azure"] },
  { name: "GCP", aliases: ["gcp", "google cloud"] },
  { name: "Docker", aliases: ["docker"] },
  { name: "Kubernetes", aliases: ["kubernetes", "k8s"] },
  { name: "Terraform", aliases: ["terraform"] },
  { name: "Ansible", aliases: ["ansible"] },
  { name: "Jenkins", aliases: ["jenkins"] },
  { name: "GitLab CI", aliases: ["gitlab ci", "gitlab-ci"] },
  { name: "GitHub Actions", aliases: ["github actions"] },
  { name: "Helm", aliases: ["helm"] },
  // Build / testing / observability
  { name: "Gradle", aliases: ["gradle"] },
  { name: "Maven", aliases: ["maven"] },
  { name: "JUnit", aliases: ["junit"] },
  { name: "Mockito", aliases: ["mockito"] },
  { name: "PIT", aliases: ["pit", "pit testing"] },
  { name: "Stryker", aliases: ["stryker"] },
  { name: "Cypress", aliases: ["cypress"] },
  { name: "Selenium", aliases: ["selenium"] },
  { name: "Splunk", aliases: ["splunk"] },
  { name: "ELK Stack", aliases: ["elk stack", "elk"] },
  { name: "Prometheus", aliases: ["prometheus"] },
  { name: "Grafana", aliases: ["grafana"] },
  // ML / AI
  { name: "Machine Learning", aliases: ["machine learning", "ml"] },
  { name: "PyTorch", aliases: ["pytorch"] },
  { name: "TensorFlow", aliases: ["tensorflow"] },
  // Auth / security
  { name: "OAuth", aliases: ["oauth", "oauth2", "oauth 2"] },
  { name: "JWT", aliases: ["jwt", "json web token"] },
  { name: "Keycloak", aliases: ["keycloak"] },
  // General
  { name: "Linux", aliases: ["linux"] },
  { name: "Git", aliases: ["git"] },
];

function wordInText(text, needle) {
  const t = (text || "").toLowerCase();
  const n = String(needle).toLowerCase();
  return new RegExp(`\\b${escapeRegex(n)}\\b`).test(t);
}

// Returns { matchedSkills, missingSkills } fully deterministically.
function computeSkillGap(cvSkills, jdText) {
  const jd = (jdText || "").toLowerCase();
  const cvList = (Array.isArray(cvSkills) ? cvSkills : []).map((s) => String(s).trim());

  // Which dictionary skills appear in the JD?
  const jdRequired = SKILL_DICTIONARY.filter((e) =>
    e.aliases.some((a) => wordInText(jd, a))
  );

  // Which of those does the candidate cover?
  const matched = [];
  const missing = [];
  for (const entry of jdRequired) {
    const covered = cvList.some((s) => entry.aliases.some((a) => wordInText(s, a)));
    if (covered) matched.push(entry.name);
    else missing.push(entry.name);
  }

  // Also catch CV skills NOT in the dictionary that literally appear in the JD
  // (e.g. a niche skill the user added to their CV).
  for (const s of cvList) {
    if (!s) continue;
    const alreadyCoveredByDict = SKILL_DICTIONARY.some((e) =>
      e.aliases.some((a) => wordInText(s, a))
    );
    if (alreadyCoveredByDict) continue;
    if (wordInText(jd, s) && !matched.some((m) => m.toLowerCase() === s.toLowerCase())) {
      matched.push(s);
    }
  }

  return { matchedSkills: matched, missingSkills: missing };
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
    const response = await postToSheet(sheetsWebAppUrl, JSON.stringify(jobData));

    console.log("[JobMatcher] Sheet response status:", response.status);

    const text = await response.text();
    console.log("[JobMatcher] Sheet response body:", text.substring(0, 200));

    if (!response.ok) {
      throw new Error(`Sheet error: ${response.status} — ${text}`);
    }

    let data;
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }

    // Apps Script returns HTTP 200 even for app-level errors, with a
    // JSON body like { success: false, error: "..." }. Surface those.
    if (data && data.success === false) {
      throw new Error(data.error || "Google Sheet rejected the request");
    }

    return data || { success: true, raw: text };
  } catch (err) {
    console.error("[JobMatcher] Sheet save failed:", err);
    throw err;
  }
}

// Google Apps Script's /exec endpoint returns a 302 redirect to
// script.googleusercontent.com. fetch() follows the redirect but converts
// the POST into a GET, dropping the body — so doPost never runs.
// Workaround: resolve the final URL with a GET, then POST to it directly.
async function postToSheet(url, body) {
  const resolve = await fetch(url, { method: "GET", redirect: "follow" });
  const finalUrl = resolve.url;

  return fetch(finalUrl, {
    method: "POST",
    headers: { "Content-Type": "text/plain;charset=utf-8" },
    body
  });
}
