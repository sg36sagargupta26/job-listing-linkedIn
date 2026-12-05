// Content script — runs on LinkedIn job pages
(function () {
  "use strict";

  if (window.__jobMatcherInjected) return;
  window.__jobMatcherInjected = true;

  let analysisResult = null;
  let isAnalyzing = false;
  let isSaving = false;
  let activeInstaCard = null; // the Instahyre job card being analyzed

  // ── Site Detection ─────────────────────────────────
  function getSite() {
    if (window.location.hostname.includes("linkedin.com")) return "linkedin";
    if (window.location.hostname.includes("naukri.com")) return "naukri";
    if (window.location.hostname.includes("instahyre.com")) return "instahyre";
    return "unknown";
  }

  // ── DOM Extraction (robust, many fallbacks) ────────────
  function extractJobDetails() {
    const site = getSite();
    // Helper: try each selector until one matches
    const find = (selectors) => {
      for (const sel of selectors) {
        const el = document.querySelector(sel);
        if (el && el.textContent.trim()) return el.textContent.trim();
      }
      return "";
    };

    let title, company, location, postedDate, description;

    if (site === "instahyre") {
      return extractInstahyreJobDetails(activeInstaCard);
    }

    if (site === "naukri") {
      // ── Naukri selectors ────────────────────────────
      title = find([
        "h1",
        ".styles_jd-header-title__VUqXW",
        '[class*="jd-header"] h1',
        '[class*="job-title"]',
        '[class*="JdTitle"]',
      ]);

      company = find([
        '[class*="jd-header"] a',
        '[class*="company-name"]',
        '[class*="companyName"]',
        '[class*="styles_jd-header-company"]',
        'a[href*="company"]',
      ]);

      // Naukri location: multiple <a> tags inside a span
      location = find([
        '[class*="styles_jhc__location"]',
        '[class*="location"]',
        '[class*="Locality"]',
      ]);
      // If the location element contains nested <a> tags, collect all values
      if (location) {
        const locEl = document.querySelector('[class*="styles_jhc__location"]') ||
                       document.querySelector('[class*="location"]');
        if (locEl) {
          const anchors = locEl.querySelectorAll("a");
          if (anchors.length > 0) {
            location = Array.from(anchors).map(a => a.textContent.trim()).join(", ");
          } else {
            location = locEl.textContent.trim();
          }
        }
      }

      postedDate = find([
        '[class*="posted"]',
        '[class*="days-ago"]',
        '[class*="styles_jd-header"] span',
      ]);

      // Naukri job description
      description = find([
        '[class*="styles_jd-content"]',
        '[class*="job-description"]',
        '[class*="jdDesc"]',
        '[class*="description"]',
        '.styles_jd-main__v02Fc',
      ]);
    } else {
      // ── LinkedIn selectors ──────────────────────────
      title = find([
        ".job-details-jobs-unified-top-card__job-title h1",
        ".jobs-unified-top-card__job-title",
        "h1.t-24",
        ".job-details-jobs-unified-top-card__job-title",
        ".topcard__title",
        ".top-card-layout__title",
        "h1",
      ]);

      company = find([
        ".job-details-jobs-unified-top-card__company-name a",
        ".jobs-unified-top-card__company-name a",
        ".job-details-jobs-unified-top-card__company-name",
        ".topcard__org-name-link",
        ".top-card-layout__subtitle",
        '[class*="company-name"]',
      ]);

      location = find([
        ".job-details-jobs-unified-top-card__bullet",
        ".jobs-unified-top-card__bullet",
        ".topcard__flavor--bullet",
        '[class*="location"]',
        ".job-details-jobs-unified-top-card__primary-description-container span",
      ]);

      postedDate = find([
        ".tvm__text.tvm__text--low-emphasis",
        ".jobs-unified-top-card__posted-date",
        ".job-details-jobs-unified-top-card__primary-description-container span.t-black--light:last-of-type",
        ".topcard__flavor--status",
        '[class*="posted"]',
      ]);

      description = find([
        ".jobs-description__content",
        ".jobs-description-content",
        ".jobs-description-content__text",
        "#job-details",
        ".jobs-box__html-content",
        "article.jobs-description",
        ".show-more-less-html__markup",
        ".description__text",
        '[class*="description"]',
      ]);
    }

    // Fallback: title from document.title
    if (!title) {
      title = document.title
        .replace(" | LinkedIn", "")
        .replace(" - Naukri.com", "")
        .replace(" Jobs", "")
        .trim();
    }

    // Clean location (remove posted date junk)
    const cleanLocation = (location || "").replace(/\s*·\s*.*$/, "").trim();

    // Fallback: get the main content area (largest text block on page)
    if (!description || description.length < 100) {
      let best = "";
      document.querySelectorAll("section, article, div").forEach((el) => {
        const text = el.textContent.trim();
        if (text.length > best.length && text.length < 20000 && !el.closest("nav, header, footer, script, style")) {
          best = text;
        }
      });
      description = best;
    }

    // Clean description: strip prefixes, collapse whitespace
    description = cleanDescription(description);

    return {
      title: title || "(untitled)",
      company: company || "(unknown)",
      location: cleanLocation || "(unknown)",
      postedDate: postedDate || "",
      description: description || "",
      url: window.location.href,
      site: site,
      scrapedAt: new Date().toISOString(),
    };
  }

  // ── Description cleanup ─────────────────────────────
  function cleanDescription(text) {
    if (!text) return "";
    return text
      .replace(/^About the job\s*/i, "")       // strip "About the job" prefix
      .replace(/^About this job\s*/i, "")
      .replace(/^Job description\s*/i, "")
      .replace(/\n+/g, " ")                      // collapse newlines to space
      .replace(/\s{2,}/g, " ")                    // collapse multiple spaces
      .trim();
  }

  // ── Instahyre Extraction ───────────────────────────
  // Instahyre shows a LIST of job cards. The full description only appears
  // in a modal after clicking a card. We analyze one card at a time.
  function extractInstahyreJobDetails(cardEl) {
    const card = cardEl && document.contains(cardEl) ? cardEl : null;

    // Try the open modal first (richest data: full JD + recruiter)
    const modal = document.querySelector(".application-modal-block, .application-modal");
    const modalVisible = !!modal && modal.offsetParent !== null;

    let title = "", company = "", location = "", postedDate = "", description = "";
    let cardTitleText = "";
    const skills = [];

    if (modalVisible) {
      const findModal = (selectors) => {
        for (const sel of selectors) {
          const el = modal.querySelector(sel);
          if (el && el.textContent.trim()) return el.textContent.trim();
        }
        return "";
      };

      title = findModal([".profile-heading h1", ".profile-info h1"]);
      company = findModal([".profile-heading .company-name", ".profile-info .company-name", ".profile-heading h2"]);

      const locEl = modal.querySelector(".job-locations");
      if (locEl) {
        const locText = locEl.textContent.trim().replace(/\s+/g, " ");
        // location text looks like "Bangalore 6-10 Years" — strip the experience part
        location = locText.replace(/\d+[-+]\d+\s*Years?/i, "").trim();
      }

      description = findModal([
        "#job-description",
        "#job-description .entries",
        ".profile-block",
        ".job-desc-subheading",
      ]);
    }

    // Fallback / supplement from the card itself
    if (card) {
      const cardTitle = card.querySelector(".employer-job-name");
      const titleAttr = cardTitle?.getAttribute("title") || "";
      const h2 = card.querySelector(".company-name");
      cardTitleText = (titleAttr || h2?.textContent || "").trim();

      // Card title format: "CompanyName - Job Title"
      if (!title) {
        const dash = cardTitleText.indexOf(" - ");
        title = dash > -1 ? cardTitleText.slice(dash + 3).trim() : cardTitleText;
      }
      if (!company) {
        const dash = cardTitleText.indexOf(" - ");
        company = dash > -1 ? cardTitleText.slice(0, dash).trim() : cardTitleText;
      }

      if (!location) {
        const locEl = card.querySelector(".employer-chips-location");
        if (locEl) location = locEl.textContent.trim().replace(/\s+/g, " ");
      }

      // Keywords/skills shown as tags on the card
      card.querySelectorAll(".job-skills li").forEach((li) => {
        const s = li.textContent.trim();
        if (s && !skills.includes(s)) skills.push(s);
      });

      // Company note is the only "description-like" text on the card itself
      if (!description) {
        const noteEl = card.querySelector(".employer-notes");
        if (noteEl) description = noteEl.textContent.trim();
      }
    }

    description = cleanDescription(description);

    // If we only have the card (no modal JD), combine note + skills so the
    // AI still has something meaningful to match against.
    if (!modalVisible && skills.length) {
      const skillText = "Required skills: " + skills.join(", ");
      description = description ? description + " " + skillText : skillText;
    }

    return {
      title: title || (cardTitleText || "(untitled)"),
      company: company || "(unknown)",
      location: location || "(unknown)",
      postedDate: postedDate || "",
      description: description || "",
      url: window.location.href,
      site: "instahyre",
      scrapedAt: new Date().toISOString(),
    };
  }

  // ── CV Text ─────────────────────────────────────────
  function buildCvText() {
    const cv = CV_DATA;
    const expText = cv.experience
      .map(
        (e) =>
          `${e.role} at ${e.company} (${e.duration})\n${e.highlights
            .map((h) => `  • ${h}`)
            .join("\n")}`
      )
      .join("\n\n");

    const eduText = typeof cv.education === "object"
      ? `${cv.education.degree}, ${cv.education.institute} (${cv.education.duration}${cv.education.cgpa ? `, CGPA: ${cv.education.cgpa}` : ""})`
      : cv.education;

    const projectsText = cv.projects
      ? "\n\nProjects:\n" + cv.projects
          .map((p) => `  • ${p.title}: ${p.description} (Tech: ${p.tech.join(", ")})`)
          .join("\n")
      : "";

    return `
Name: ${cv.name}
Title: ${cv.title}
Education: ${eduText}
Skills: ${cv.allSkillsFlat.join(", ")}

Experience:
${expText}${projectsText}

Summary: ${cv.summary}`.trim();
  }

  // ── Instahyre per-card buttons ─────────────────────
  function injectInstahyreButtons() {
    if (getSite() !== "instahyre") return;

    document.querySelectorAll(".employer-row").forEach((card) => {
      if (card.querySelector(".jm-analyze-card-btn")) return;

      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "jm-analyze-card-btn";
      btn.textContent = "🎯 Analyze Match";
      btn.addEventListener("click", async (e) => {
        e.preventDefault();
        e.stopPropagation();

        // Fresh state for each new analysis
        activeInstaCard = card;
        analysisResult = null;
        isAnalyzing = false;
        isSaving = false;

        // Immediately switch the panel to a loading state so the previous
        // job's results never linger on screen.
        const root = document.getElementById("jm-overlay-root");
        if (root && root._refs) {
          root._refs.panel.style.display = "block";
          root._refs.floatingBtn.style.display = "none";
          showView(root._refs, "loading");
          root._refs.loadingText.textContent = "Analyzing with DeepSeek...";
        }

        // Capture the current modal text so we can detect when the NEW job
        // description actually loads (Instahyre reuses one modal for all cards).
        const oldJd = document.querySelector("#job-description, #job-description .entries");
        const oldText = oldJd ? oldJd.textContent.trim() : "";

        // Open the job modal (click the "View job" anchor/button)
        const viewBtn = card.querySelector(".btn-interested, a#employer-profile-opportunity");
        if (viewBtn) viewBtn.click();

        // Wait for the modal + full job description to render (and actually change)
        const desc = await waitForInstaDescription(6000, oldText);

        if (!desc) {
          // Even without modal, try analyzing from card data
          console.log("[JobMatcher] Instahyre modal didn't load a JD; using card data");
        }
        await runAnalysis();
      });

      // Insert into the action-links area (or card if absent)
      const host = card.querySelector(".action-links") || card.querySelector(".job-info-box") || card;
      host.appendChild(btn);
    });
  }

  function waitForInstaDescription(timeoutMs, oldText) {
    return new Promise((resolve) => {
      const start = Date.now();
      const timer = setInterval(() => {
        const jd = document.querySelector("#job-description, #job-description .entries");
        const text = jd ? jd.textContent.trim() : "";
        // Only accept the text once it's loaded AND differs from the previous
        // job's description (so a stale modal isn't mistaken for fresh data).
        const changed = !oldText || text !== oldText;
        if (text.length > 100 && changed) {
          clearInterval(timer);
          resolve(text);
        } else if (Date.now() - start > timeoutMs) {
          clearInterval(timer);
          resolve(text.length > 100 ? text : "");
        }
      }, 250);
    });
  }

  // ── UI ───────────────────────────────────────────────
  function createOverlay() {
    const existing = document.getElementById("jm-overlay-root");
    if (existing) existing.remove();

    const root = document.createElement("div");
    root.id = "jm-overlay-root";
    root.innerHTML = `
      <div id="jm-floating-btn">
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <circle cx="11" cy="11" r="8"></circle>
          <line x1="21" y1="21" x2="16.65" y2="16.65"></line>
          <line x1="8" y1="11" x2="14" y2="11"></line>
          <line x1="11" y1="8" x2="11" y2="14"></line>
        </svg>
      </div>
      <div id="jm-panel" style="display:none;">
        <div id="jm-panel-header">
          <span id="jm-panel-title">🎯 Job Matcher</span>
          <button id="jm-close-btn">&times;</button>
        </div>
        <div id="jm-panel-body">
          <div id="jm-initial-view">
            <p class="jm-desc">Compare this job against your CV using DeepSeek AI.</p>
            <button id="jm-analyze-btn" class="jm-btn jm-btn-primary">Analyze Match</button>
          </div>
          <div id="jm-results-view" style="display:none;">
            <div id="jm-score"></div>
            <button id="jm-save-btn" class="jm-btn jm-btn-success">📊 Save to Sheet</button>
            <div id="jm-action-section" style="display:none;">
              <div class="jm-section-title jm-action-title">📧 Recruiter Contact</div>
              <div id="jm-action-content"></div>
            </div>
            <div id="jm-matched-skills"></div>
            <div id="jm-missing-skills"></div>
            <div id="jm-strengths"></div>
            <div id="jm-gaps"></div>
            <div id="jm-summary"></div>
          </div>
          <div id="jm-loading-view" style="display:none;">
            <div class="jm-spinner"></div>
            <p id="jm-loading-text">Analyzing with DeepSeek...</p>
          </div>
          <div id="jm-error-view" style="display:none;">
            <p class="jm-error-text"></p>
            <button id="jm-retry-btn" class="jm-btn jm-btn-primary">Retry</button>
          </div>
        </div>
      </div>
    `;

    document.body.appendChild(root);

    // ── Prevent scroll propagation (capture phase + stopImmediatePropagation) ──
    const panelBody = root.querySelector("#jm-panel-body");
    
    // Intercept wheel at capture phase — before page handlers see it
    panelBody.addEventListener("wheel", (e) => {
      const { scrollTop, scrollHeight, clientHeight } = panelBody;
      const atTop = scrollTop <= 0;
      const atBottom = scrollTop + clientHeight >= scrollHeight - 1;

      if ((e.deltaY < 0 && atTop) || (e.deltaY > 0 && atBottom)) {
        e.preventDefault();
        e.stopImmediatePropagation();
        return;
      }
      // Scrolling within panel — block page from seeing it
      e.stopImmediatePropagation();
    }, { capture: true, passive: false });

    // Also block wheel on the whole panel from leaking out
    const panel = root.querySelector("#jm-panel");
    panel.addEventListener("wheel", (e) => {
      e.stopImmediatePropagation();
    }, { capture: true, passive: false });

    const floatingBtn = root.querySelector("#jm-floating-btn");
    const closeBtn = root.querySelector("#jm-close-btn");

    floatingBtn.addEventListener("click", () => {
      panel.style.display = "block";
      floatingBtn.style.display = "none";
    });

    closeBtn.addEventListener("click", () => {
      panel.style.display = "none";
      floatingBtn.style.display = "flex";
    });

    root.querySelector("#jm-analyze-btn").addEventListener("click", runAnalysis);
    root.querySelector("#jm-retry-btn").addEventListener("click", runAnalysis);
    root.querySelector("#jm-save-btn").addEventListener("click", saveToSheet);

    // Store refs on root for later
    root._refs = {
      floatingBtn, panel,
      analyzeBtn: root.querySelector("#jm-analyze-btn"),
      saveBtn: root.querySelector("#jm-save-btn"),
      retryBtn: root.querySelector("#jm-retry-btn"),
      initialView: root.querySelector("#jm-initial-view"),
      resultsView: root.querySelector("#jm-results-view"),
      loadingView: root.querySelector("#jm-loading-view"),
      errorView: root.querySelector("#jm-error-view"),
      loadingText: root.querySelector("#jm-loading-text"),
      errorText: root.querySelector(".jm-error-text"),
      score: root.querySelector("#jm-score"),
      matchedSkills: root.querySelector("#jm-matched-skills"),
      missingSkills: root.querySelector("#jm-missing-skills"),
      strengths: root.querySelector("#jm-strengths"),
      gaps: root.querySelector("#jm-gaps"),
      summary: root.querySelector("#jm-summary"),
      actionSection: root.querySelector("#jm-action-section"),
      actionContent: root.querySelector("#jm-action-content"),
    };

    // Set site-aware title
    const site = getSite();
    const siteLabel = site === "naukri" ? "Naukri" : site === "instahyre" ? "Instahyre" : "LinkedIn";
    const titleEl = root.querySelector("#jm-panel-title");
    if (titleEl) titleEl.textContent = `🎯 Job Matcher — ${siteLabel}`;

    // On Instahyre, also inject per-card Analyze buttons
    if (site === "instahyre") {
      injectInstahyreButtons();
    }

    console.log(`[JobMatcher] Overlay injected on ${site}:`, window.location.href);
  }

  // ── Safe messaging ─────────────────────────────────
  // After the extension is reloaded/updated, an already-injected content
  // script loses access to chrome.runtime (its context is invalidated),
  // which throws "Cannot read properties of undefined (reading 'sendMessage')".
  // Guard against that with a clear message instead of a cryptic error.
  function sendMessage(message) {
    if (typeof chrome === "undefined" || !chrome.runtime || !chrome.runtime.id) {
      throw new Error("Extension context is stale. Please reload the page and try again.");
    }
    return chrome.runtime.sendMessage(message);
  }

  // ── Analysis ─────────────────────────────────────────
  async function runAnalysis() {
    const root = document.getElementById("jm-overlay-root");
    if (!root || isAnalyzing) return;
    const refs = root._refs;

    isAnalyzing = true;
    showView(refs, "loading");

    try {
      const job = extractJobDetails();
      console.log("[JobMatcher] Extracted job:", job.title, "@", job.company, "| desc length:", job.description.length);

      if (!job.description || job.description.length < 50) {
        throw new Error("Could not extract enough job description text. Try scrolling down to load the full job description first.");
      }

      refs.loadingText.textContent = "Analyzing with DeepSeek AI...";
      const cvText = buildCvText();

      const response = await sendMessage({
        type: "ANALYZE_JOB",
        jobDescription: job.description,
        cvText: cvText,
        cvSkills: CV_DATA.allSkillsFlat,
      });

      if (!response.success) throw new Error(response.error);

      analysisResult = response.data;
      const emails = extractEmails(job.description);
      renderResults(refs, analysisResult, emails);
      showView(refs, "results");
      console.log("[JobMatcher] Analysis complete:", analysisResult.matchPercentage + "%", "| emails:", emails);
    } catch (err) {
      console.error("[JobMatcher] Error:", err.message);
      refs.errorText.textContent = err.message;
      showView(refs, "error");
    } finally {
      isAnalyzing = false;
    }
  }

  // ── Email Extraction ─────────────────────────────────
  function extractEmails(text) {
    if (!text) return [];
    const emailRegex = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
    const matches = text.match(emailRegex) || [];
    // Deduplicate, filter common false positives
    const blocked = ["noreply@", "no-reply@", "donotreply@", "example@", "test@", "@example.com", "@linkedin.com"];
    const seen = new Set();
    return matches.filter(email => {
      const lower = email.toLowerCase();
      if (seen.has(lower)) return false;
      if (blocked.some(b => lower.includes(b))) return false;
      seen.add(lower);
      return true;
    });
  }

  // ── Render ───────────────────────────────────────────
  function renderResults(refs, result, emails) {
    const { matchPercentage, matchedSkills, missingSkills, strengths, gaps, summary } = result;
    const scoreColor = matchPercentage >= 80 ? "#16a34a" : matchPercentage >= 60 ? "#ca8a04" : "#dc2626";

    refs.score.innerHTML = `
      <div class="jm-score-circle" style="border-color:${scoreColor};color:${scoreColor}">
        <span class="jm-score-num">${matchPercentage}%</span>
        <span class="jm-score-label">Match</span>
      </div>`;

    refs.matchedSkills.innerHTML = `
      <div class="jm-section-title jm-match">✅ Matched (${matchedSkills.length})</div>
      <div class="jm-tags">${matchedSkills.map((s) => `<span class="jm-tag jm-tag-match">${s}</span>`).join("")}</div>`;

    refs.missingSkills.innerHTML = missingSkills.length
      ? `<div class="jm-section-title jm-miss">⚠️ Missing (${missingSkills.length})</div>
         <div class="jm-tags">${missingSkills.map((s) => `<span class="jm-tag jm-tag-miss">${s}</span>`).join("")}</div>`
      : "";

    refs.strengths.innerHTML = strengths.length
      ? `<div class="jm-section-title">💪 Strengths</div>
         <ul class="jm-list">${strengths.map((s) => `<li>${s}</li>`).join("")}</ul>`
      : "";

    refs.gaps.innerHTML = gaps.length
      ? `<div class="jm-section-title">📋 Gaps</div>
         <ul class="jm-list">${gaps.map((g) => `<li>${g}</li>`).join("")}</ul>`
      : "";

    refs.summary.innerHTML = summary ? `<div class="jm-summary-box">${summary}</div>` : "";

    // ── Quick Action Section (extracted emails) ───
    if (emails && emails.length > 0) {
      const emailLinks = emails.map(e =>
        `<a href="mailto:${escapeHtml(e)}" class="jm-action-email">${escapeHtml(e)}</a>`
      ).join(", ");
      refs.actionContent.innerHTML = `
        <div class="jm-action-row"><span class="jm-action-label">📧 Found ${emails.length} email${emails.length > 1 ? "s" : ""}:</span> ${emailLinks}</div>
        <p class="jm-action-hint">Click to cold-mail the recruiter</p>
      `;
      refs.actionSection.style.display = "block";
    } else {
      refs.actionSection.style.display = "none";
    }
  }

  function escapeHtml(str) {
    const div = document.createElement("div");
    div.textContent = str;
    return div.innerHTML;
  }

  // ── Save ─────────────────────────────────────────────
  async function saveToSheet() {
    const root = document.getElementById("jm-overlay-root");
    if (!root || isSaving) return;
    const refs = root._refs;

    isSaving = true;
    const btn = refs.saveBtn;
    btn.textContent = "Saving...";
    btn.disabled = true;

    try {
      const job = extractJobDetails();
      const payload = {
        ...job,
        matchPercentage: analysisResult.matchPercentage,
        matchedSkills: (analysisResult.matchedSkills || []).join(", "),
        missingSkills: (analysisResult.missingSkills || []).join(", "),
        summary: analysisResult.summary,
        actionEmail: extractEmails(job.description).join(", "),
      };

      const response = await sendMessage({
        type: "SAVE_TO_SHEET",
        jobData: payload,
      });

      if (!response.success) throw new Error(response.error);

      btn.textContent = "✅ Saved!";
      setTimeout(() => {
        // Minimize the popup after a successful save
        refs.panel.style.display = "none";
        refs.floatingBtn.style.display = "flex";
        btn.textContent = "📊 Save to Sheet";
        btn.disabled = false;
      }, 800);
    } catch (err) {
      console.error("[JobMatcher] Save failed:", err.message);
      btn.textContent = "❌ Failed — Retry";
      btn.disabled = false;
      // Show the real error so it's not a mystery
      refs.errorText.textContent = err.message || "Unknown error";
      showView(refs, "error");
      setTimeout(() => { btn.textContent = "📊 Save to Sheet"; }, 2500);
    } finally {
      isSaving = false;
    }
  }

  // ── Helpers ──────────────────────────────────────────
  function showView(refs, view) {
    refs.initialView.style.display = view === "initial" ? "block" : "none";
    refs.resultsView.style.display = view === "results" ? "block" : "none";
    refs.loadingView.style.display = view === "loading" ? "block" : "none";
    refs.errorView.style.display = view === "error" ? "block" : "none";
  }

  // ── Init (aggressive — inject button immediately) ────
  let lastUrl = window.location.href;

  function init() {
    console.log("[JobMatcher] Initializing on:", window.location.href);
    lastUrl = window.location.href;
    createOverlay();
  }

  // ── SPA navigation detection (LinkedIn doesn't reload) ──
  // Monitor URL changes every second
  setInterval(() => {
    // Instahyre renders cards via Angular without URL changes — keep buttons fresh
    if (getSite() === "instahyre") {
      injectInstahyreButtons();
    }
    if (window.location.href !== lastUrl) {
      console.log("[JobMatcher] SPA navigation detected:", window.location.href);
      lastUrl = window.location.href;
      // Reset all state
      analysisResult = null;
      isAnalyzing = false;
      isSaving = false;
      // Re-inject fresh overlay
      createOverlay();
    }
  }, 1000);

  // Also watch for overlay removal (LinkedIn might strip our DOM)
  const observer = new MutationObserver(() => {
    const existing = document.getElementById("jm-overlay-root");
    if (!existing) {
      console.log("[JobMatcher] Overlay removed by page, re-injecting");
      analysisResult = null;
      isAnalyzing = false;
      isSaving = false;
      createOverlay();
    }
  });
  observer.observe(document.body, { childList: true, subtree: false });

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
