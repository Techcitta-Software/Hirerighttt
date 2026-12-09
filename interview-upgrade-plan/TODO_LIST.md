# HireRighttt AI Interview Module — Complete Upgrade & Fix TODO List

> **Folder:** `interview-upgrade-plan/`  
> **Scope:** Full architecture, interactive turn loop, background answer saving, question skipping, Deepgram Nova-3 STT/voice pipeline, Gemini TTS/LLM resilience, scoring persistence, recording uploads, and onboarding lifecycle.  
> **Status:** Implementation & automated verification complete (see per-item status below; 2 hardware/audio items noted cleanly as partial or requiring a live human mic check).
> **Scale Hardening (100K+ users):** Added atomic Postgres `SELECT ... FOR UPDATE` transactions (`interview_session_atomic.py`), `KeyedTable.sync_clean` UoW integration, bounded LRU session lock/rate-limit/auth caches (`ratelimit.py`, `runtime.py`), client-side preloaded turn skipping (`-6` LLM calls/session), and single-key hedging suppression.

---

## Executive Baseline (Verified Before Any Changes)

- **Backend unit suite (`pytest`):** 74 passed (`test_streaming_stt.py`, `test_stt.py`, `test_interview_qa_categories.py`, `test_interview_onboarding_lock.py`, `test_interview_weighting.py`, `test_interviewer_persona.py`, `test_gemini_client.py`) — mocked upstream APIs.
- **Frontend unit suite (`vitest`):** 5 files, 78 tests passed (`answerTiming.test.ts`, `audioStreamStt.test.ts`, `interviewTurnLoop.test.ts`, `interviewFlowEnhancements.test.ts`, `InterviewCompletePage.test.tsx`).
- **Headless Chromium Sandbox E2E (`qa_sandbox_run.py`):** Passed Q1→Q4 auto-advance (`3.45s–4.04s` after final STT), Q4→Q5 skip (`1.26s–1.45s`), `/interview/complete` Q&A table, reload persistence, and `/onboarding -> /dashboard` redirect lock.
- **Live Deepgram Nova-3 (`en-IN`) Streaming & REST Test (`test_live_voice_accuracy.py` + `probe_dg_raw.py`):**
  - Clean 100 ms real-time streaming achieved `0.994–1.0` confidence and 0 hallucination on room hum/hiss noise (`"Hello, Ava. I architected a distributed Python service using FastAPI Redis caching, and PostgreSQL connection pooling to handle 50,000 requests per minute."`).
  - **Live quirks observed:** Bursty 50 ms streaming cadence triggered an early `speech_final=True` / `turn_complete` split that dropped `"deployed"`; `"FastAPI"` pluralized to `"FastAPIs"` once even with `keyterm=FastAPI`; Gemini TTS (`gemini-3.8-flash-tts`) hit `HTTP 429` under single-key traffic.

---

## Quick 2-Line Summary (All Planned Upgrades)

1. **Save answers quietly in the background:** Save each answer locally first and move straight to the next question so the call feels instant, uploading to the backend in the background with auto-retry.
2. **Stop erasing newer answers when late speech arrives:** Update `record_answer` to modify the target question index in place on the server instead of truncating turns recorded after it.
3. **Cut the 4–9 s pause between questions:** Use preloaded questions and prefetched Ava audio for standard turns instead of forcing a blocking `/api/interview/next` AI rewrite on every single answer.
4. **Don't freeze the screen waiting for "Thank you":** Advance the UI caption as soon as the turn commits and schedule acknowledgement + next-question audio back-to-back.
5. **Fix skipping into a blank question:** Never jump straight into an ungenerated `pending-fallback` or missing offline slot; generate a real question first whenever a slot has empty text.
6. **Make spoken "skip" work reliably & block typed accidental submits:** Allow single-word spoken skips even during speech or after `"um..."`, while stopping typed phrases like `"move on"` from auto-submitting inside the text box.
7. **Stop speech from one question leaking into the next:** Clear `pendingMeta` cleanly and tag every audio utterance with its question turn ID so delayed finals from skipped turns never land on the next question.
8. **Fix the mic silently dying after false pause detections:** Reset `listeningRef.current` on `flush()` and capture `draftBeforeJoin` before joining transcripts so resuming mid-answer always re-arms the mic.
9. **Upgrade streaming noise detection & camera-less interruption:** Add smart neural VAD (not just volume RMS/peak) to Path A streaming, widen thinking-pause tolerance, and allow voice interruption even when camera is off.
10. **Stop opening Deepgram sockets in the waiting room & fix retakes:** Defer opening `/api/interview/stt/stream` until joining the room with valid auth, reset Web Speech fallback flags on `retake()`, and share a deterministic `SESSION_SECRET`.
11. **Don't hide scoring failures or lose results on page refresh:** Stop masking failed `/api/interview/score` calls with temporary local scores, and reload saved results from `/api/me` if `/interview/complete` is refreshed.
12. **Share one Gemini rate-limit pool & protect recordings/onboarding:** Queue TTS through `gemini_client`'s shared limiter/rotation, fix TTS cooldown recovery, keep video uploads safe across tab closes, and lock onboarding only on room entry.

---

## P0 — Critical Fixes (Interactivity, Background Save, Skip, STT Boundaries, Scoring)

### 1. Background Answer Saving & Non-Blocking Turn Transitions
- [x] **1.1 Build durable client outbox for `/api/interview/answer` (Non-blocking save)**
  - **Problem:** `submitAnswer` awaits `advanceAfterAnswer` -> `saveAnswerBeforeAdvance(recordInterviewAnswer)` before `moveTo(nextIdx)` (`frontend/src/pages/InterviewPage.tsx:2743-2832`, `frontend/src/lib/interviewTurnFlow.ts:119-134`, `frontend/src/lib/answerTiming.ts:240-254`). Answering never finishes until server DB persistence + `/next` complete.
  - **Fix:** Store each submitted/skipped `(sessionId, questionIndex, question, answer, advanceReason)` synchronously in a local `sessionStorage`/IndexedDB outbox, advance immediately, and drain `/api/interview/answer` asynchronously in strict `questionIndex` order using `AbortController` timeouts (fixing `answerTiming.ts:246-249` where `Promise.race` left un-aborted 45s fetches running in duplicate), exponential backoff, and online auto-flush. Ensure `finish()` waits for (or passes) all pending outbox items before `/api/interview/score`. (`frontend/src/lib/interviewAnswerOutbox.ts`, `frontend/src/pages/InterviewPage.tsx`)
- [x] **1.2 Fix server `record_answer` truncating later turns on background/carry-over updates**
  - **Problem:** `backend/app/services/interview_session_lifecycle.py:231-232` runs `if index < len(history): history = history[:index] + [turn]`. When `appendToPreviousAnswer` (`InterviewPage.tsx:857-877`) sends late speech for `index` after turn `index + 1` already exists, the backend wipes all subsequent turns.
  - **Fix:** Update `history[index] = turn` in place (padding missing sparse entries if needed) and serialize per-session DB updates atomically (`jsonb_set` / row lock) so background answer writes never clobber concurrent turns. (`interview_session_lifecycle.py`, `interview_session_atomic.py`, `api_dispatch.py`, `uow.py`)
- [x] **1.3 Stop running `inCarryOverWindow` before echo checks & fix final-turn `lateWordsRef` loss**
  - **Problem:** `InterviewPage.tsx:900` runs `inCarryOverWindow()` before `looksLikeEchoOf` (`L909`) and `classifySpokenSegment` (`L930`), allowing Ava speaker bleed during carryover to append into the prior answer; `lateWordsRef` is discarded when `finishesHere` is true on the final turn (`L2844-2848`).
  - **Fix:** Run echo & content filters first, guard `inCarryOverWindow` when `questionStartedAtRef.current === 0` or during `ack`, and flush trailing `lateWordsRef` onto the final turn before scoring. (`frontend/src/pages/InterviewPage.tsx`)
- [x] **1.4 Eliminate per-turn `/api/interview/next` LLM stalls, unused TTS prefetches & double acks**
  - **Problem:** `InterviewPage.tsx:2680-2686` forces `usePreloaded = false` and `api_dispatch.py:2342-2352` skips cached batch questions whenever `answer.trim()` is non-empty, causing a live 4–9s LLM call on every turn, discarding TTS prefetched via `nextPrefetchText` (`L1685`), adding `NEXT_QUESTION_BRIDGE_AFTER_MS` (2.5s), and producing double acknowledgements (`ACK_LINES` + LLM reaction prefix).
  - **Fix:** Advance immediately onto valid preloaded/prefetched questions when available, pre-generate or speculatively fetch live adaptive follow-ups in the background once the candidate crosses `MIN_ANSWER_WORDS`, keep `/api/interview/next` only for deferred/unwritten slots, and avoid speaking both canned `ACK_LINES` and LLM reaction prefixes on the same turn. (Verified in E2E: `/api/interview/next` invoked only twice for deferred Q7/Q8.)
- [x] **1.5 Stop blocking next-question UI display on `waitForAckPlayback()`**
  - **Problem:** `InterviewPage.tsx:2806, 2822` awaits `waitForAckPlayback()` (up to 2.5s ack + bridge delay) before calling `moveTo(nextIdx)`.
  - **Fix:** Update state/UI to `nextIdx` immediately upon turn commit and queue Ava's short ack + next question audio back-to-back on the Web Audio playback timeline.

### 2. Question Skipping & Spoken Command Reliability
- [x] **2.1 Fix Skip / Empty Answer landing on blank `pending-fallback` or undefined offline questions**
  - **Problem:** `InterviewPage.tsx:2680-2686` sets `usePreloaded = true` for skips and empty answers without checking `isDeferredAdaptiveQuestion` / `isPreloadedInterviewQuestion` (`frontend/src/lib/adaptiveInterview.ts:36-42`). Skipping turn 6 advances into turn 7 (`{ text: '', focus: 'pending-fallback' }`) — rendering a blank screen for 20s; skipping on offline single-question sessions advances to `questions[nextIdx] === undefined`.
  - **Fix:** Always require `isPreloadedInterviewQuestion(preloaded) && !isDeferredAdaptiveQuestion(preloaded)` before setting `usePreloaded = true`; otherwise fetch `/api/interview/next` (or generate/wrap cleanly) before advancing, and align `totalTurnsRef` (`Math.max(..., 7)` bug) with actual session plan length.
- [x] **2.2 Fix single-word spoken `"skip"` / `"pass"`, partial-draft skips & `"I don't know, skip"`**
  - **Problem:**
    - `classifySpokenSegment` (`frontend/src/lib/speech.ts:401`) drops `< 2` content words as `'noise'`, blocking single-word `"skip"` / `"pass"` during Ava playback.
    - Anchored `SKIP_ONLY_RE` (`^...$`, `answerTiming.ts:100`) fails after short false starts (`"um skip"`, `"I don't know pass"`), stalling until the 3:00 clock expires.
    - `"I don't know, next question"` sends `"I don't know"`, plays `"Thank you."`, and triggers an LLM follow-up.
  - **Fix:** Detect explicit skip/next commands before `< 2`-word noise filtering and after brief false-start/I-don't-know prefixes, routing skip intent cleanly to `reason = 'skip'` (`MOVE_ON_LINE` instead of `"Thank you."`).
- [x] **2.3 Prevent typed drafts from auto-submitting mid-typing & fix `skipQuestion` / `stayOnQuestion` loops**
  - **Problem:** `decideAnswerTick` (`answerTiming.ts:321`) runs `answerDoneCommand(text)` even when `input.typedDraft` is true; `skipQuestion()` (`InterviewPage.tsx:2431-2439`) erases `draftRef` before submission succeeds; `stayOnQuestion` (`L2542-L2559` + `L1826-L1861`) stalls auto-retry on skip/typed/short drafts while letting `timeUpRef` hammer retries every tick without backoff.
  - **Fix:** Require `!input.typedDraft` for voice-command auto-submit, restore draft on failed skip, enforce `resubmitNotBeforeRef` backoff on `timeUpRef`, drive `stayOnQuestion` retries via an explicit retry timer, and harden Q0 `"end the interview"` guard (`L2644`).
- [x] **2.4 Clear leaked 60-second `nudgeMutedUntilRef` when interrupting silence nudges**
  - **Problem:** `nudgeCandidate` sets `nudgeMutedUntilRef = Date.now() + 60_000` (`InterviewPage.tsx:2407`). Neural TTS barge-in calls `cancelSpeech()` (`neuralVoice.ts:603-618` skips `onEnd`/`onError`), so `nudgeMutedUntilRef` stays muted across turns for 60s.
  - **Fix:** Reset `nudgeMutedUntilRef.current = 0` inside `handleBargeIn()` (`L1469-1474`) and in the per-question reset effect (`L1638-1663`).

### 3. STT Turn Boundaries, Mic Deadlock & Voice Gating
- [x] **3.1 Fix `pendingMeta` queue leak and `stop()` flush reset causing turn bleeding**
  - **Problem:** In `frontend/src/lib/audioStreamStt.ts`, `pendingMeta` (`L455`) is never shifted/cleared on `turn_complete` (`L316-324`), empty `scheduleFlushTimeout` (`L185-195`), or `stop()` (`L640-664`). Additionally, `stop()` resets `currentStartedAt = 0; lastVoicedAt = 0; awaitingFinalCount = 0` **before** sending `{ type: 'flush' }`, causing late finals from skipped turns to fall back to `Date.now()`, miss `segmentMetaRef`, and leak into the next question once `ignoreTranscriptRef` resets (`InterviewPage.tsx:1640`).
  - **Fix:** Clear/pop `pendingMeta` across `turn_complete`, timeout, and `stop()`; send `flush` before tearing down timestamps or stamp every streamed chunk/utterance with a monotonic client `turnGen` / `utteranceId`; align `FINAL_FLUSH_TIMEOUT_MS` (3.2s) and `POST_FINAL_SETTLE_MS` (350ms) with `TRANSCRIPT_JOIN_MS` (18s) so late finals either settle cleanly or route silently to their original turn index.
- [x] **3.2 Fix silent microphone deadlock on `voice-complete` backoff**
  - **Problem:** In `InterviewPage.tsx:2607-2625`, `await moonshineVadRef.current?.flush()` pauses MicVAD / stops `audioStreamStt` (`wantListening = false`) while leaving `listeningRef.current = true`. When `shouldResumeListeningInsteadOfSubmitting` returns `true`, `if (... && !listeningRef.current)` skips restarting the mic, leaving it deaf. Line `2618` also evaluates `transcriptBeforeJoin` *after* `await joinTranscript()`, hiding words arrived during join.
  - **Fix:** Set `listeningRef.current = false` when `flush()` stops capture (or restart capture unconditionally on resume backoff) and capture `transcriptBeforeJoin = draftRef.current` before awaiting `flush()` / `joinTranscript()`.
- [x] **3.3 Fix camera-less & device-voice barge-in leaving neural TTS stuck at 0.2 gain**
  - **Problem:** `handleVadBargeIn` (`InterviewPage.tsx:965`) blocks `'stop'` when `!usingNeuralVoice() || !lipRef.current.moving()`, while `bargeInGate.ts:87-115` transitions to `stopped = true` and stops emitting `'release'`, pinning neural volume at `0.2`.
  - **Fix:** Allow sustained candidate VAD / 1+ clear interim words to stop Ava when camera is disabled/unavailable or device voice is active, and restore speech / reset `bargeInGate` whenever a `'stop'` signal is suppressed.

### 4. Scoring Reliability & Refresh Persistence
- [x] **4.1 Propagate `/api/interview/score` errors instead of masking with local scores**
  - **Problem:** `scoreInterviewRemote` (`frontend/src/lib/interviewAgentClient.ts:691-730`) catches failures/timeouts and returns `runLocalInterviewScore()`, marking `interviewFinishJob` as `'done'`, hiding Retry, leaving the server session `'active'`, failing `/api/interview`, and wiping results on next `/api/me` sync. `InterviewPage.tsx` also overwrites `scored.integrity` locally.
  - **Fix:** Throw on non-2xx/timeout errors from `/api/interview/score` so `interviewFinishJob` enters `'failed'` with working Retry UI, and preserve server-authoritative `integrity` fields.
- [x] **4.2 Recover in-flight / completed results if `/interview/complete` refreshes**
  - **Problem:** `interviewFinishJob.ts` is memory-only; refreshing `/interview/complete` bounces candidates via `<Navigate to="/dashboard" />` (`InterviewCompletePage.tsx:96`) or shows a stale prior retake's `localStorage` result.
  - **Fix:** Store active `sessionId` in `sessionStorage` and fetch latest session/result via `pullInterviewFromApi()` before redirecting on reload.

---

## P1 — High-Priority Reliability, Voice Accuracy & Architecture Upgrades

### 5. Deepgram Nova-3 & Streaming Audio Polish
- [ ] **5.1 Upgrade Path A voice activity detection & tune pause/silence windows** *(Partial: aligned `_wav_is_silent` to `0.0045` / `0.015` in `stt.py` and removed spurious `turn_complete` on unexpected WS drops in `streaming_stt.py`; neural Silero / adaptive noise-floor gating inside `pcm-capture-worklet.js` and `UtteranceEnd` handling in `audioStreamStt.ts` remain open)*
  - **Problem:** `audioStreamStt.ts:25-28, 475` gates purely on amplitude (`rms >= 0.0035 && peak >= 0.012`, synthetic `prob = 0.85` to `bargeInGate`), allowing steady noise to hold `capturing` open and clicks to duck TTS. Fixed `SPEECH_HANGOVER_MS = 750` (800 ms) + `silenceAdvanceMs` (`1.4–2.6s` with still-lips adjustment) prematurely cuts off 2–3s thinking pauses. Bursty network pacing caused Deepgram `speech_final=True` to drop `"deployed"` once in live testing (`task-2688`). Also `backend/app/services/stt.py:48-49, 191` (`0.006` / `0.025`) is stricter than frontend Silero (`0.0045` / `0.015`).
  - **Fix:** Pair `pcm-capture-worklet.js` with neural VAD (Silero) or adaptive noise floor gating, tune pause/hangover & Deepgram `endpointing` / `utterance_end_ms` (handle `UtteranceEnd` in `audioStreamStt.ts` and skip spurious `turn_complete` on unexpected WS drops in `streaming_stt.py:525-530`), relax `silenceAdvanceMs` slightly for natural pauses, align `_wav_is_silent` to frontend thresholds, and verify language config (`en-IN` vs `en`/`multi`).
- [x] **5.2 Fix Moonshine 90s WASM stall, sticky Web Speech fallback & inline recognition bugs**
  - **Problem:** `preferGeminiStt` (`InterviewPage.tsx:987`) checks `isGeminiSttEnabled()`, bypassing the `!localReady()` guard in `moonshineVadStt.ts:171-194` during 20s cooldowns and stalling up to 90s inside `moonshineStt.ts:176`. `shouldStickToWebSpeechFallback` locks permanently on minor errors and `retake()` never resets fallback/failure refs. Inline `startWebSpeechListening` (`InterviewPage.tsx:1490-1580`) lacks `segmentMetaRef`, locale rotation, and leaks raw interims into `draftRef`.
  - **Fix:** Wire `preferGeminiStt` to capability readiness only, wrap `waitUntilReady` inside timeout budget (`25s` cap in `moonshineStt.ts`), reset all fallback refs in `retake()`, and cleanly re-initialize STT controller (`sttRetryNonce`).
- [x] **5.3 Harden WS startup, multi-worker tokens, auth & provider telemetry**
  - **Problem:** Path A opens Deepgram sockets in the waiting room (`InterviewPage.tsx:972`), racing `ensureApiSession()` (401 permanently disables streaming via `fetchSttWsConfig` null return). Unset `SESSION_SECRET` generates per-worker random `_DEV_WS_SECRET` (`streaming_stt.py:40, 117-120`), failing `4401` across multi-worker processes (`WEB_CONCURRENCY=2`). Client `close` cancels `ev_task` before flushed finals arrive (`tts_node.py:248-260`), `_authenticate_stt_websocket` skips `active_only=True`, and `audioStreamStt.ts:179, 296` / `geminiStt.ts` hardcode `'gemini'` instead of reporting `'deepgram'`.
  - **Fix:** Await `authReadyPromiseRef` before opening `/ws-token` stream, enforce deterministic shared dev signing key + `WEB_CONCURRENCY > 1` warning, flush before cancelling `ev_task` (`0.65s` drain), verify `active_only=True` user, and propagate provider telemetry (`deepgram` vs `gemini`).
- [x] **5.4 Fix `GeminiLiveSttSession` setup if Gemini Live is ever re-enabled**
  - Ensure `backend/app/services/streaming_stt.py:216-229` passes `"generationConfig": {"responseModalities": ["TEXT"]}` and `"inputAudioTranscription": {}` when `STT_STREAM_PROVIDER=gemini` with a `STT_LIVE_MODEL`.

### 6. `/api/interview/next` Backend Authority, TTS & Gemini Contention
- [x] **6.1 Make `/api/interview/next` server-authoritative & session-safe**
  - Fixed `api_dispatch.py` to reject `status == 'completed'` sessions (`409 SESSION_COMPLETED`), ignore untrusted client `history`/`role`/`level`/`jobDescription` overrides, serialize via short Postgres row-locked transactions (`interview_session_atomic.py`), preserve JD/non-tech metadata (`planSlot`, `scoringProfile`, `questionModel`, `lookFor`) & validation, propagate `404`/`410`/`429` cleanly, check `AbortSignal` in `sendWithReconnect`, and forward `varietySeed`/`fresher`/`history` in `interview_llm_questions.py`.
- [x] **6.2 Fix Neural TTS cooldown recovery, rate pooling & scoring latency**
  - `neuralVoice.ts` re-probes cleanly on `nextProbeAt`; backend `tts.py` gates stream setup & first chunk behind `gemini_client._llm_gate()` with shared cooldown maps; single-key cross-model hedging is suppressed; `interview_llm_eval.py` uses `thinking='minimal'` & 18s/30s budget; `meta_node.py` model constants aligned to `gemini-3.5-flash-lite`.

### 7. Recording Uploads, Onboarding Lockout & Lifecycle Integrity
- [ ] **7.1 Guard post-interview S3 video uploads & PDF report generation** *(Partial: fixed client `fetchInterviewRecordingPlayback` `403` handling while keeping server `403` rule intact; client IndexedDB upload durability across `/interview/complete` tab closes remains open)*
  - Wire existing IndexedDB persistence helpers (`frontend/src/lib/interviewRecorder.ts`) or track upload completion on `/interview/complete` with `beforeunload` protection so closing early doesn't drop videos; implement or remove the dead `403` `GET /api/interview/recordings/playback` route (`api_dispatch.py:2560-2563`); avoid relying solely on `/dashboard/report` mounting for PDF artifact generation.
- [x] **7.2 Fix `endInterviewEarly`, resume hydration, onboarding lock timing & `CompleteStep` step mismatch**
  - Serialized `endInterviewEarly` behind any active `advancingRef` turn; hydrated `savedAnswersRef` & `getQueuedAnswersMap` inside `startInterview`; removed premature onboarding lock from `AiInterviewStep` & waiting-room mount (locks on room entry); fixed `CompleteStep.tsx` / `ProfileWizard.tsx` `onEditStep(2)` (`WizardStep`).

---

## P2 — End-to-End Verification Plan (After Fixes)

- [x] **P2.1 Automated unit & regression coverage**
  - Added Vitest `interviewAnswerOutbox.test.ts` (3 tests) + Pytest `test_interview_concurrency_and_scale.py` (4 concurrency, non-truncation, UoW `sync_clean`, and bounded-cache 100K-scale tests) and updated existing backend/frontend test suites.
- [ ] **P2.2 Headless Chromium & Live Network Verification** *(Partial: automated Chromium E2E passed; live human mic/speaker hardware call pending)*
  - [x] Re-run headless Chromium E2E (`e2e_interview_verify.py`) across non-blocking slow `/answer` advance (`<400ms`), Skip mid-interview, simulated network failure + outbox retry, deferred `/api/interview/next` Q7/Q8, `/interview/complete` Q&A table + reload recovery, and fresh-context crash-resume to Question 3.
  - [ ] Execute a real microphone/speaker call check using live Deepgram Nova-3 + Gemini keys in a live browser session with human audio to validate room speaker AEC and multi-second thinking pauses end to end.
