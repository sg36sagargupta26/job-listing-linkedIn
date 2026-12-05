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

  // Fully deterministic skill gap — no AI involved.
  const dictionary = await getActiveDictionary();
  const { matchedSkills, missingSkills } = computeSkillGap(cvSkills, jobDescription, dictionary);
  await recordDiscovery(jobDescription, cvSkills, dictionary);

  // The AI only fills qualitative commentary. Skills and score are computed above.
  const prompt = `You are a job fit analyzer. Compare the candidate's CV against the job description.

Return a JSON object with this exact structure (no markdown, no extra text):
{
  "strengths": ["<brief strength>", ...],
  "gaps": ["<brief gap>", ...],
  "summary": "<one-line overall fit assessment>"
}

Rules:
- strengths: 2-4 short, specific things the candidate brings to THIS job.
- gaps: 2-4 short, specific things the candidate lacks for THIS job.
- Do NOT include skills or a match percentage — the system computes those separately.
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
function computeSkillGap(cvSkills, jdText, dictionary) {
  const jd = (jdText || "").toLowerCase();
  const cvList = (Array.isArray(cvSkills) ? cvSkills : []).map((s) => String(s).trim());
  const dict = Array.isArray(dictionary) ? dictionary : SKILL_DICTIONARY;

  // Which dictionary skills appear in the JD?
  const jdRequired = dict.filter((e) =>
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
    const alreadyCoveredByDict = dict.some((e) =>
      e.aliases.some((a) => wordInText(s, a))
    );
    if (alreadyCoveredByDict) continue;
    if (wordInText(jd, s) && !matched.some((m) => m.toLowerCase() === s.toLowerCase())) {
      matched.push(s);
    }
  }

  return { matchedSkills: matched, missingSkills: missing };
}

// ── Automatic skill discovery (self-learning dictionary) ──
// Watches for skills that keep appearing in JDs but aren't yet in the
// dictionary. Once a candidate is seen in N distinct jobs, it's promoted
// into the active dictionary so future analyses pick it up automatically.
const DISCOVERY_KEY = "skillDiscovery";
const PROMOTE_THRESHOLD = 3;

const DISCOVERY_STOP_ACRONYMS = new Set([
  "THE", "AND", "FOR", "YOU", "ARE", "NOT", "ALL", "ANY", "ONE", "TWO",
  "OUR", "YOUR", "THIS", "THAT", "WITH", "WILL", "HAVE", "FROM", "MORE",
  "JOB", "ROLE", "TEAM", "DAY", "PLUS", "MUST", "GET", "NEW", "END", "USA",
  "UK", "IN", "ON", "AT", "TO", "IS", "BE", "AS", "IT", "DO", "WE", "CAN",
  "MAY", "SHOULD", "WOULD", "COULD", "THAN", "THEN", "THEM", "THEY", "WHEN",
  "WHAT", "WHICH", "WHO", "HOW", "WHY", "VERY", "JUST", "ALSO", "ONLY",
  "EVER", "EACH", "MOST", "SOME", "SUCH", "OVER", "INTO", "OUT", "OFF",
  "UP", "DOWN", "PER", "VIA", "LTD", "INC", "LLC", "PVT", "PTO", "WFO",
  "WFH", "FULL", "PART", "TIME", "YEAR", "YEARS",
]);

// Common non-skill proper nouns (locations, etc.) that would otherwise be
// mistaken for skills during discovery.
const DISCOVERY_STOP_WORDS = new Set([
  "bangalore", "bengaluru", "mumbai", "hyderabad", "pune", "delhi",
  "gurgaon", "gurugram", "noida", "chennai", "kolkata", "remote",
  "india", "united", "states", "monday", "tuesday", "wednesday",
  "thursday", "friday", "saturday", "sunday", "january", "february",
  "march", "april", "june", "july", "august", "september", "october",
  "november", "december",
]);

function buildKnownSet(dictionary) {
  const s = new Set();
  for (const e of dictionary) {
    if (e.name) s.add(e.name.toLowerCase());
    for (const a of e.aliases || []) s.add(a.toLowerCase());
  }
  return s;
}

function hashString(str) {
  let h = 0;
  for (let i = 0; i < str.length; i++) {
    h = (h << 5) - h + str.charCodeAt(i);
    h |= 0;
  }
  return String(h);
}

// Extract candidate skills from a JD: PascalCase/camelCase tokens, all-caps
// acronyms, and mid-sentence Capitalized words (e.g. "Datadog", "Salesforce").
// Ignores dictionary and CV skills.
function extractCandidateSkills(jdText, knownSet, cvSet) {
  const candidates = new Set();

  // PascalCase / camelCase: TypeScript, GraphQL, FastAPI, PostgreSQL, PowerBI
  for (const m of (jdText.match(/\b[A-Z][a-z]+(?:[A-Z][a-zA-Z]*)+\b/g) || [])) {
    candidates.add(m);
  }
  // Mixed-case like gRPC, iOS, NodeJS
  for (const m of (jdText.match(/\b[a-z]+[A-Z][A-Za-z]*\b/g) || [])) {
    candidates.add(m);
  }
  // All-caps acronyms: AWS, GCP, REST
  for (const m of (jdText.match(/\b[A-Z]{2,6}\b/g) || [])) {
    if (!DISCOVERY_STOP_ACRONYMS.has(m)) candidates.add(m);
  }
  // Single capitalized words that appear mid-sentence (not after a period).
  // Sentence-initial words are usually English prose, not skills.
  const capRe = /\b[A-Z][a-z]{2,}\b/g;
  let m;
  while ((m = capRe.exec(jdText)) !== null) {
    const before = jdText.slice(Math.max(0, m.index - 1), m.index);
    if (m.index === 0) continue; // first word of text
    if (/[.!?]\s*$/.test(jdText.slice(0, m.index))) continue; // sentence start
    candidates.add(m[0]);
  }

  const out = [];
  for (const c of candidates) {
    const key = c.toLowerCase();
    if (knownSet.has(key) || cvSet.has(key)) continue;
    if (DISCOVERY_STOP_WORDS.has(key)) continue;
    if (key.length < 2) continue;
    out.push(c);
  }
  return out;
}

async function getActiveDictionary() {
  const { [DISCOVERY_KEY]: discovery } = await chrome.storage.local.get(DISCOVERY_KEY);
  const extra = [];
  if (discovery) {
    for (const entry of Object.values(discovery)) {
      if (entry && entry.count >= PROMOTE_THRESHOLD) {
        extra.push({ name: entry.name, aliases: entry.aliases || [entry.name.toLowerCase()] });
      }
    }
  }
  return extra.length ? SKILL_DICTIONARY.concat(extra) : SKILL_DICTIONARY;
}

async function recordDiscovery(jdText, cvSkills, dictionary) {
  try {
    const knownSet = buildKnownSet(dictionary);
    const cvSet = new Set((Array.isArray(cvSkills) ? cvSkills : []).map((s) => String(s).toLowerCase()));
    const candidates = extractCandidateSkills(jdText, knownSet, cvSet);
    if (!candidates.length) return;

    const { [DISCOVERY_KEY]: existing } = await chrome.storage.local.get(DISCOVERY_KEY);
    const discovery = existing || {};
    const jdHash = hashString((jdText || "").toLowerCase().replace(/\s+/g, " "));

    for (const name of candidates) {
      const key = name.toLowerCase();
      let entry = discovery[key];
      if (!entry) {
        entry = discovery[key] = { name, aliases: [key], count: 0, jdHashes: [] };
      }
      if (!entry.jdHashes.includes(jdHash)) {
        entry.jdHashes.push(jdHash);
        entry.count = entry.jdHashes.length;
        entry.lastSeen = Date.now();
        if (entry.count === PROMOTE_THRESHOLD) {
          console.log(`[JobMatcher] ⭐ Promoted new skill to dictionary: ${name} (seen in ${PROMOTE_THRESHOLD} distinct jobs)`);
        } else {
          console.log(`[JobMatcher] 🔎 New skill candidate: ${name} (${entry.count}/${PROMOTE_THRESHOLD})`);
        }
      }
    }

    // Cap stored entries to keep storage tidy (drop least-recently-seen first)
    const keys = Object.keys(discovery);
    if (keys.length > 300) {
      keys.sort((a, b) => (discovery[a].lastSeen || 0) - (discovery[b].lastSeen || 0));
      for (const k of keys.slice(0, keys.length - 300)) delete discovery[k];
    }

    await chrome.storage.local.set({ [DISCOVERY_KEY]: discovery });
  } catch (err) {
    console.warn("[JobMatcher] Skill discovery failed:", err.message);
  }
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
