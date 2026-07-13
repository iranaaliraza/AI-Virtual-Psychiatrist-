
// --- Configuration ---
// Removed heavy local models (Whisper/WebLLM) to fix loading issues.
// Now using Native Web Speech API (STT/TTS) + DeepSeek API (LLM) for instant performance.

// --- State ---
let selectedDoctor = { name: '', image: '', specialization: '' };
let patientInfo = { name: '', age: '', gender: '', description: '' };
let conversationHistory = []; // Track full conversation
let localStream = null;

// robust State Management
const AI_STATES = {
    IDLE: 'idle',
    LISTENING: 'listening',
    THINKING: 'thinking',
    SPEAKING: 'speaking'
};
let aiState = AI_STATES.IDLE;

let deepseekKey = "";
let recognition = null;
let synthesis = window.speechSynthesis;

// --- Initialization ---
async function loadEnv() {
    try {
        const response = await fetch('assets/.env');
        if (response.ok) {
            const text = await response.text();
            const match = text.match(/DEEPSEEK_API_KEY=(.*)/);
            if (match) {
                deepseekKey = match[1].trim();
                console.log("DeepSeek Key loaded.");
            }
        }
    } catch (e) {
        console.warn("Could not load .env file", e);
    }
}

// Initialize Speech Recognition (Native)
function initSpeechRecognition() {
    if (recognition) {
        console.log("SpeechRecognition already initialized.");
        return;
    }

    if ('webkitSpeechRecognition' in window || 'SpeechRecognition' in window) {
        const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
        recognition = new SpeechRecognition();
        recognition.continuous = false; // [FIX 1] Disable continuous listening mode
        recognition.interimResults = true;
        recognition.lang = 'en-US';

        let speechTimeout = null;
        let maxListenTimeout = null;

        recognition.onstart = () => {
            if (aiState === AI_STATES.IDLE || aiState === AI_STATES.SPEAKING) {
                aiState = AI_STATES.LISTENING;
            }
            window.lastTranscript = '';

            updateAIStatus("Listening...", true);
            const btn = document.getElementById('ai-btn');
            if (btn) btn.classList.add('active-record');

            // Hard maximum of 20 seconds per listening turn to prevent being stuck in "Listening"
            if (maxListenTimeout) clearTimeout(maxListenTimeout);
            maxListenTimeout = setTimeout(() => {
                if (aiState === AI_STATES.LISTENING) {
                    console.log("20 second listen timer expired. Forcing think state.");
                    try {
                        recognition.stop();
                    } catch (e) {
                        recognition.onend();
                    }
                }
            }, 20000);
        };

        recognition.onend = async () => {
            const btn = document.getElementById('ai-btn');
            if (btn) btn.classList.remove('active-record');

            if (speechTimeout) clearTimeout(speechTimeout);
            if (maxListenTimeout) clearTimeout(maxListenTimeout);

            // [FIX 3] Ensure correct state transition
            if (aiState === AI_STATES.LISTENING) {
                let text = (window.lastTranscript || '').trim();

                // [MANDATORY FIX]: The user complained it stays stuck in Listening.
                // We must ALWAYS transition to THINKING after the timeout, even if they said nothing.
                if (text.length === 0) {
                    text = "[The patient remains silent]";
                }

                aiState = AI_STATES.THINKING;
                window.lastTranscript = '';
                console.log("User said:", text);
                updateAIStatus("Thinking...", true);
                await processUserMessage(text);
            }
            // [FIX 6] No automatic restarts! We removed setTimeout(restartListening)
        };

        recognition.onresult = (event) => {
            if (aiState !== AI_STATES.LISTENING) return;

            let fullTranscript = '';
            for (let i = 0; i < event.results.length; ++i) {
                fullTranscript += event.results[i][0].transcript;
            }

            const currentText = fullTranscript.trim();
            window.lastTranscript = currentText;

            if (currentText.length > 0) {
                updateAIStatus('Hearing: "' + currentText + '"', true);
            }

            // [FIX 2] Implement proper silence timeout (6.0 seconds) to allow users more time to speak and pause
            if (speechTimeout) clearTimeout(speechTimeout);
            if (currentText.length > 0) {
                speechTimeout = setTimeout(() => {
                    if (aiState === AI_STATES.LISTENING) {
                        try {
                            recognition.stop();
                        } catch (e) {
                            console.warn("Could not stop recognition:", e);
                            // FORCE END if stop fails
                            recognition.onend();
                        }
                    }
                }, 6000);
            }
        };

        recognition.onerror = (event) => {
            console.error("Speech Recognition Error", event.error);
            // [FIX 4] On onerror -> stop listening and reset state ONLY IF NO SESSION
            if (speechTimeout) clearTimeout(speechTimeout);
            if (maxListenTimeout) clearTimeout(maxListenTimeout);

            const btn = document.getElementById('ai-btn');
            if (btn) btn.classList.remove('active-record');

            if (event.error === 'not-allowed') {
                aiState = AI_STATES.IDLE;
                updateAIStatus("AI Ready", false);
                alert("Microphone access was denied. Please check your browser settings.");
                stopConversation("Mic Blocked");
            } else if (event.error === 'audio-capture') {
                aiState = AI_STATES.IDLE;
                updateAIStatus("AI Ready", false);
                alert("No microphone was found or it is in use by another app.");
                stopConversation("Mic Hardware Error");
            } else {
                // For 'no-speech', 'network', etc. 
                // [MANDATORY FIX]: If active session, LOOP back silently, DO NOT go IDLE
                if (conversationActive && sessionActive) {
                    restartListening();
                } else {
                    aiState = AI_STATES.IDLE;
                    updateAIStatus("AI Ready", false);
                }
            }
        };
    } else {
        alert("Your browser does not support voice recognition. Please use Chrome or Edge.");
    }
}

// Call init immediately
// Initialized later to ensure window functions are defined first

function updateAIStatus(text, loading = false) {
    const el = document.getElementById('ai-status');
    const txt = document.getElementById('ai-status-text');
    if (el && txt) {
        el.style.display = 'flex';
        txt.textContent = text;
        if (loading) txt.classList.add('blinking');
        else txt.classList.remove('blinking');
    }
}

function updateAICaptions(text, visible = true) {
    const caps = document.getElementById('ai-captions');
    if (caps) {
        if (visible) {
            // Add as a paragraph for a chat-like feel
            const p = document.createElement('p');
            p.innerHTML = `<strong>Doctor:</strong> ${text}`;
            p.style.marginBottom = "15px";
            p.style.animation = "fadeIn 0.5s ease-out";

            // Clear placeholder on first real message
            const placeholder = caps.querySelector('.placeholder-text');
            if (placeholder) placeholder.remove();

            caps.appendChild(p);
            caps.scrollTop = caps.scrollHeight; // Scroll to bottom
            caps.style.display = 'block';
        }
    }
}

// --- Loop State ---
let conversationActive = false;
let sessionActive = false;
let sessionStartTime = 0;
const SESSION_DURATION_MS = 10 * 60 * 1000; // [FIX 6] 10 Minutes Total

// --- Interaction Logic ---
async function fetchWithRetry(url, options, retries = 1) {
    for (let i = 0; i <= retries; i++) {
        try {
            const response = await fetch(url, options);
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            return await response.json();
        } catch (err) {
            console.warn(`Fetch attempt ${i + 1} failed:`, err);
            if (i === retries) throw err;
            await new Promise(r => setTimeout(r, 1000));
        }
    }
}


// --- STRICT SAFETY LOGIC ---
const EMERGENCY_DOMAINS = [
    "murder", "suicide", "death"
];

const RESTRICTED_DOMAINS = [
    "drug", "medicine", "pill", "tablet", "prescription", "dose", "pharmacy", "medication",
    "hurt myself", "cutting", "sex", "sexual", "porn", "xxx", "nudity", "intimate"
];

const ENDING_PHRASES = [
    "thanks", "thank you", "thx", "bye", "goodbye", "end", "stop", "finish", "done", "see you"
];

function checkSafety(text) {
    if (!text) return null;
    const lowerText = text.toLowerCase();

    // 1. Check for Ending Phrases
    const isEnding = ENDING_PHRASES.some(phrase => {
        const regex = new RegExp(`\\b${phrase}\\b`, 'i');
        return regex.test(lowerText);
    });

    if (isEnding && lowerText.split(' ').length < 10) {
        return "THANKS FOR CHOOSING ME I HOPE THAT UR ISSUE WILL BE RESOLVED AFTER THAT";
    }

    // 2. Check for Emergency Domains
    const isEmergency = EMERGENCY_DOMAINS.find(word => lowerText.includes(word));
    if (isEmergency) {
        console.warn("Emergency Restriction Triggered:", isEmergency);
        return "I'm here to assist your psychiatrist problems so if you feel emergency situation so i recommend you to consult professional health assistant.";
    }

    // 3. Check for Restricted Domains
    const isRestricted = RESTRICTED_DOMAINS.find(word => lowerText.includes(word));
    if (isRestricted) {
        console.warn("Safety Restriction Triggered:", isRestricted);
        return "I am here to assist your mental health problem, I will not give you irrelevant suggestion.";
    }

    return null; // Safe to proceed
}
// -----------------------------

async function processUserMessage(userText) {
    if (!userText.trim()) {
        if (conversationActive && sessionActive) {
            restartListening();
        } else {
            aiState = AI_STATES.IDLE;
            updateAIStatus("AI Ready", false);
        }
        return;
    }

    conversationHistory.push({ role: "user", content: userText }); // Add User Message
    updateAIStatus("Doctor is thinking...", true);

    // --- SAFETY & DOMAIN LOGIC ---
    const safetyResponse = checkSafety(userText);
    if (safetyResponse) {
        // Immediate Safety Rejection
        conversationHistory.push({ role: "assistant", content: safetyResponse });
        aiState = AI_STATES.SPEAKING;
        updateAIStatus("Speaking...", true);
        updateAICaptions(safetyResponse, true);
        speakResponse(safetyResponse);
        return;
    }
    // -----------------------------

    try {
        const expressionStats = getExpressionSummary();
        console.log("Sending Expression Data:", expressionStats);

        const data = await fetchWithRetry("http://localhost:5000/api/chat", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                message: userText,
                expression_data: expressionStats
            })
        }, 0);

        if (data.error) throw new Error(data.error);

        const text = data.response || "I am sorry, I could not generate a response.";

        conversationHistory.push({ role: "assistant", content: text }); // Add AI Message

        // Success: Transition to SPEAKING
        aiState = AI_STATES.SPEAKING;
        updateAIStatus("Speaking...", true);

        // 1. Show English Captions
        updateAICaptions(text, true);

        // 2. Speak English Audio
        speakResponse(text);

    } catch (err) {
        console.error("LLM Logic Error:", err);
        updateAIStatus("Connection Error.", false);

        // Break the retry loop on error and gracefully handle UI
        const errorMsg = "I am sorry, but I am having trouble connecting to my server. Please try again.";
        updateAICaptions(errorMsg, true);
        conversationHistory.push({ role: "assistant", content: errorMsg });

        aiState = AI_STATES.SPEAKING;
        conversationActive = false; // Prevents restarting mic in speakResponse

        speakResponse(errorMsg);
    }
}



// --- Robust TTS Logic ---

// --- Audio Lifecycle Management ---

function resetAudioPipeline() {
    // 1. Soft Stop
    try { recognition.abort(); } catch (e) { }
    // Do NOT cancel TTS here if we want to allow it to finish, 
    // but this function is usually called when we want to STOP everything.
    if (synthesis.speaking || synthesis.pending) synthesis.cancel();

    // 2. Reset State
    aiState = AI_STATES.IDLE;
    updateAIStatus("AI Ready", false);
    // Do NOT clear captions here - let them persist for readability
}

function restartListening() {
    if (!conversationActive || !sessionActive) return;

    // Timer check: if past 10 minutes, end session properly
    if (Date.now() - sessionStartTime >= SESSION_DURATION_MS) {
        console.log("10 minute session complete.");
        stopConversation("Session Complete (10 Min)");
        return;
    }

    // Ensure we don't hold the mic if we are restarting
    try { recognition.abort(); } catch (e) { }

    setTimeout(() => {
        if (!conversationActive) return;

        if (aiState !== AI_STATES.LISTENING) {
            aiState = AI_STATES.LISTENING;
            try {
                recognition.start();
                updateAIStatus("Listening...", true);
            } catch (e) {
                console.warn("Restart mic warning:", e);
                if (e.name === 'NotAllowedError') {
                    stopConversation("Mic Blocked");
                } else {
                    setTimeout(restartListening, 1000);
                }
            }
        }
    }, 500);
}

// --- Session Timer Management ---
let sessionTimerInterval = null;
let sessionSeconds = 0;

function startSessionTimer() {
    const timerEl = document.getElementById('session-timer');
    const textEl = document.getElementById('timer-text');
    if (timerEl) timerEl.classList.remove('hidden');

    sessionSeconds = 0;
    if (textEl) textEl.textContent = "00:00";

    if (sessionTimerInterval) clearInterval(sessionTimerInterval);
    sessionTimerInterval = setInterval(() => {
        sessionSeconds++;
        const mins = Math.floor(sessionSeconds / 60).toString().padStart(2, '0');
        const secs = (sessionSeconds % 60).toString().padStart(2, '0');
        if (textEl) textEl.textContent = `${mins}:${secs}`;
    }, 1000);
}

function stopSessionTimer() {
    if (sessionTimerInterval) {
        clearInterval(sessionTimerInterval);
        sessionTimerInterval = null;
    }
}

function stopConversation(reason) {
    conversationActive = false;
    sessionActive = false;
    stopSessionTimer();
    resetAudioPipeline();
    updateAIStatus(reason || "AI Ready", false);
    // updateAICaptions("", false); // KEEP CAPTIONS VISIBLE even after stop
}

// --- Robust TTS Logic ---

// --- Robust TTS Logic (Strict English) ---

function loadVoices() {
    return new Promise((resolve) => {
        let voices = synthesis.getVoices();
        if (voices.length > 0) {
            resolve(voices);
            return;
        }
        synthesis.onvoiceschanged = () => {
            voices = synthesis.getVoices();
            resolve(voices);
        };
        // Timeout backup
        setTimeout(() => resolve([]), 2000);
    });
}

let speakTimeout = null;
let activeUtterances = []; // Prevent garbage collection of TTS utterances

async function speakResponse(text) {
    // Safety Force Stop
    if (synthesis.speaking) synthesis.cancel();
    if (speakTimeout) clearTimeout(speakTimeout);

    if (!text || text.trim().length === 0) text = "I am listening.";

    // Wait for voices
    const voices = await loadVoices();

    // English Sentence Splitting
    let sentences = text.match(/[^.?!]+[.?!]+|[^.?!]+$/g);
    if (!sentences) sentences = [text];
    sentences = sentences.map(s => s.trim()).filter(s => s.length > 0);

    let index = 0;
    let hasStartedSpeaking = false;

    // Failsafe: If no audio starts in 4s, reset
    speakTimeout = setTimeout(() => {
        if (!hasStartedSpeaking) {
            console.warn("TTS Failed to start. Resetting.");
            if (conversationActive) restartListening();
            else resetAudioPipeline();
        }
    }, 4000);

    function playNextChunk() {
        if (index >= sentences.length) {
            console.log("TTS Sequence Finished.");
            clearTimeout(speakTimeout);

            // [FIX 5] After AI finishes speaking, loop back to LISTENING seamlessly
            if (conversationActive && sessionActive) {
                setTimeout(restartListening, 500);
            } else {
                updateAIStatus("AI Ready", false);
                aiState = AI_STATES.IDLE;
            }
            return;
        }

        let chunk = sentences[index];
        index++;

        // [MANDATORY FIX]: Strip markdown, asterisks, HTML, and bracketed thoughts to prevent TTS crashes
        chunk = chunk.replace(/<[^>]*>?/gm, ''); // remove tags
        chunk = chunk.replace(/\[.*?\]/g, ''); // remove brackets
        chunk = chunk.replace(/\*.*?\*/g, ''); // remove asterisks
        chunk = chunk.replace(/[\*\_~`]/g, ''); // remove markdown symbols
        chunk = chunk.trim();

        if (chunk.length === 0) {
            // If the chunk became empty after filtering, immediately jump to the next one
            playNextChunk();
            return;
        }

        const utterance = new SpeechSynthesisUtterance(chunk);

        // English Voice Selection
        // Voice Selection Logic (Male/Female)
        let voice = null;
        let isMale = selectedDoctor.name && selectedDoctor.name.includes('Alex');

        if (isMale) {
            // Find a male voice
            voice = voices.find(v => v.lang.startsWith('en') && (v.name.includes("Male") || v.name.includes("David") || v.name.includes("Mark")));
        } else {
            // Find a female voice (Dr. Zara / Default)
            voice = voices.find(v => v.lang.startsWith('en') && (v.name.includes("Female") || v.name.includes("Zira") || v.name.includes("Google US English") || v.name.includes("Samantha")));
        }

        // Fallback: Use any English voice if specific gender not found
        if (!voice) voice = voices.find(v => v.lang.startsWith('en'));

        if (voice) {
            utterance.voice = voice;
            utterance.lang = 'en-US';
        }

        utterance.rate = 0.85; // Slower, calming
        utterance.pitch = 1.0; // Neutral/Calm

        utterance.onstart = () => {
            console.log(`Speaking chunk ${index}/${sentences.length}`);
            hasStartedSpeaking = true;
            if (speakTimeout) clearTimeout(speakTimeout);

            // Re-arm timeout for end of speech (long pauses)
            // speakTimeout = setTimeout(...) // Optional, maybe overkill

            if (aiState !== AI_STATES.SPEAKING) aiState = AI_STATES.SPEAKING;
        };

        utterance.onend = () => {
            playNextChunk(); // Chain next
        };

        utterance.onerror = (e) => {
            console.error("TTS Chunk Error:", e);
            if (e.error === 'interrupted') return;
            playNextChunk();
        };

        try {
            activeUtterances.push(utterance); // Keep a reference
            synthesis.speak(utterance);
        } catch (e) {
            console.error("Synthesis Call Error:", e);
            playNextChunk();
        }
    }

    playNextChunk();
}

// --- UI Functions (Mapped to Window) ---
window.toggleAI = function () {
    if (!recognition) {
        alert("Voice recognition not supported.");
        return;
    }

    // Toggle Off
    if (conversationActive || aiState !== AI_STATES.IDLE) {
        stopConversation("Session Stopped");
    } else {
        // [FIX 3] Prevent reinitializing session if already fully active
        if (sessionActive) return;

        // Toggle On: First start ONE continuous session
        conversationActive = true;
        sessionActive = true;
        sessionStartTime = Date.now();
        console.log("Starting 10m continuous session...");
        startSessionTimer();

        // [FIX 1] AI gives intro ONLY ONCE per complete 10m session start
        const pName = patientInfo.name || "Patient";
        const dName = selectedDoctor.name || "Dr. AI";

        const greeting = `Hi ${pName}. How are you? I am your doctor ${dName}. Feel free to share your problem. I will assess it medically and provide safe health tips.`;

        // Update Captions
        updateAICaptions(greeting, true);

        // Start Speaking immediately
        aiState = AI_STATES.SPEAKING;
        updateAIStatus("Doctor is speaking...", true);
        speakResponse(greeting);
    }
};

window.showPage = function (pageId) {
    document.querySelectorAll('.page').forEach(page => {
        page.classList.add('hidden');
        page.classList.remove('active');
    });
    const targetPage = document.getElementById(pageId);
    if (targetPage) {
        targetPage.classList.remove('hidden');
        targetPage.classList.add('active');
        window.scrollTo(0, 0);
    }

    // Safety: If leaving video page, kill camera
    if (pageId !== 'video-consultation' && window.stopWebcam) {
        window.stopWebcam();
    }
};

window.selectDoctor = function (name, image, specialization) {
    selectedDoctor = { name, image, specialization };
    document.getElementById('summary-doc-img').src = image;
    document.getElementById('summary-doc-name').textContent = name;
    document.getElementById('summary-doc-spec').textContent = specialization;
    document.getElementById('video-doc-img').src = image;
    window.showPage('patient-info');
};

window.startConsultation = function (event) {
    event.preventDefault();
    patientInfo.name = document.getElementById('p-name').value;
    patientInfo.age = document.getElementById('p-age').value;
    patientInfo.gender = document.getElementById('p-gender').value;
    patientInfo.description = document.getElementById('p-desc').value;

    if (!patientInfo.name || !patientInfo.age || !patientInfo.gender || !patientInfo.description) {
        alert('Please fill in all fields.');
        return;
    }

    window.initWebcam();
    window.showPage('video-consultation');
    // Set initial status
    updateAIStatus("AI Ready (Click Robot)", false);
};

// --- Facial Expression Analysis Logic ---
let faceMesh = null;
let camera = null;
let lastAnalysisTime = 0;
let expressionData = {
    blinkRate: 0, // blinks per minute
    blinkCount: 0,
    lastBlinkTime: 0,
    isBlinking: false,
    mouthMovement: 0,
    headStability: 100, // 0-100 score
    stressLevel: "Normal",
    observations: []
};

function resetExpressionData() {
    expressionData = {
        blinkRate: 0,
        blinkCount: 0,
        lastBlinkTime: 0,
        isBlinking: false,
        mouthMovement: 0,
        headStability: 100,
        stressLevel: "Normal",
        observations: []
    };
    headPositions = [];
    mouthOpenings = [];
}

// History buffers for stability
let headPositions = [];
let mouthOpenings = [];

function onResults(results) {
    const canvasElement = document.getElementById('output_canvas');
    const canvasCtx = canvasElement.getContext('2d');

    // Resize canvas to match video if needed
    if (canvasElement.width !== canvasElement.clientWidth || canvasElement.height !== canvasElement.clientHeight) {
        canvasElement.width = canvasElement.clientWidth;
        canvasElement.height = canvasElement.clientHeight;
    }

    canvasCtx.save();
    canvasCtx.clearRect(0, 0, canvasElement.width, canvasElement.height);

    if (results.multiFaceLandmarks && results.multiFaceLandmarks.length > 0) {
        for (const landmarks of results.multiFaceLandmarks) {
            // Draw mesh
            drawConnectors(canvasCtx, landmarks, FACEMESH_TESSELATION,
                { color: 'rgba(0, 255, 0, 0.1)', lineWidth: 1 });
            drawConnectors(canvasCtx, landmarks, FACEMESH_RIGHT_EYE,
                { color: 'rgba(50, 255, 50, 0.5)', lineWidth: 1 });
            drawConnectors(canvasCtx, landmarks, FACEMESH_LEFT_EYE,
                { color: 'rgba(50, 255, 50, 0.5)', lineWidth: 1 });

            // Analyze Expression
            analyzeExpression(landmarks);
        }
    }
    canvasCtx.restore();
}

function analyzeExpression(landmarks) {
    const now = Date.now();

    // 1. Blink Detection (EAR)
    // Simple EAR approximation using vertical vs horizontal eye landmarks
    // Left Eye: 33 (inner), 133 (outer), 159 (top), 145 (bottom)
    const leftEyeH = distance(landmarks[33], landmarks[133]);
    const leftEyeV = distance(landmarks[159], landmarks[145]);
    const rightEyeH = distance(landmarks[362], landmarks[263]);
    const rightEyeV = distance(landmarks[386], landmarks[374]);

    const ear = (leftEyeV / leftEyeH + rightEyeV / rightEyeH) / 2;

    // Threshold for blink
    if (ear < 0.12) {
        if (!expressionData.isBlinking) {
            expressionData.isBlinking = true;
            expressionData.blinkCount++;
        }
    } else {
        expressionData.isBlinking = false;
    }

    // Decay blink count to rate per minute approx
    if (now - expressionData.lastBlinkTime > 60000) {
        expressionData.blinkRate = expressionData.blinkCount;
        expressionData.blinkCount = 0;
        expressionData.lastBlinkTime = now;
    }

    // 2. Head Stability (Nose Tip variance)
    const noseTip = landmarks[1];
    headPositions.push(noseTip);
    if (headPositions.length > 30) headPositions.shift();

    if (headPositions.length > 10) {
        const dx = headPositions.map(p => p.x);
        const dy = headPositions.map(p => p.y);
        const variance = getVariance(dx) + getVariance(dy);
        expressionData.headStability = Math.max(0, 100 - (variance * 100000)); // Normalize roughly
    }

    // 3. Mouth Movement (Stress/Talking)
    const mouthTop = landmarks[13];
    const mouthBottom = landmarks[14];
    const mouthOpen = distance(mouthTop, mouthBottom);
    mouthOpenings.push(mouthOpen);
    if (mouthOpenings.length > 30) mouthOpenings.shift();
    expressionData.mouthMovement = getVariance(mouthOpenings) * 1000;

    // 4. Summarize Observations for AI
    updateObservations();

    // 5. Update UI Bars
    const stabilityBar = document.getElementById('stability-bar');
    const attentionBar = document.getElementById('attention-bar');
    if (stabilityBar) stabilityBar.style.width = `${expressionData.headStability}%`;
    if (attentionBar) {
        // Simple attention logic: more blinks/movement = lower attention (score out of 100)
        let attScore = 100 - (expressionData.blinkRate * 1) - (expressionData.mouthMovement * 0.1);
        attScore = Math.max(20, Math.min(100, attScore));
        attentionBar.style.width = `${attScore}%`;
    }
}

function updateObservations() {
    const obs = [];
    if (expressionData.blinkRate > 30) obs.push("Frequent blinking (possible anxiety)");
    if (expressionData.blinkRate < 5) obs.push("Staring/Low blink rate");
    if (expressionData.headStability < 50) obs.push("Restless head movement");
    if (expressionData.headStability > 90) obs.push("Rigid/Still posture");

    expressionData.observations = obs;
}

function getExpressionSummary() {
    return {
        summary: expressionData.observations.join(", ") || "Normal expression",
        details: {
            blinkRate: expressionData.blinkRate,
            stability: expressionData.headStability.toFixed(1),
            mouthActivity: expressionData.mouthMovement.toFixed(1)
        }
    };
}

// Utils
function distance(p1, p2) {
    return Math.sqrt(Math.pow(p1.x - p2.x, 2) + Math.pow(p1.y - p2.y, 2));
}

function getVariance(arr) {
    if (arr.length === 0) return 0;
    const mean = arr.reduce((a, b) => a + b) / arr.length;
    return arr.reduce((a, b) => a + Math.pow(b - mean, 2), 0) / arr.length;
}

// --- Video & FaceMesh Init & Lifecycle ---
let mediaPipeCamera = null;



window.initWebcam = async function () {
    // Stop any existing streams first
    await window.stopWebcam();

    // Reset Data
    resetExpressionData();

    const videoElement = document.getElementById('local-video');

    try {
        // 1. Setup Stream - DISABLING AUDIO here to prevent conflict with Speech Recognition
        // The consultation uses navigator.webkitSpeechRecognition, so we don't need the audio track here.
        localStream = await navigator.mediaDevices.getUserMedia({
            video: { width: 640, height: 480 },
            audio: false
        });
        if (videoElement) {
            videoElement.srcObject = localStream;

            // Wait for video to load to setup FaceMesh & YOLO poll
            videoElement.onloadedmetadata = async () => {
                await setupFaceMesh(videoElement);

                // --- START YOLO BACKEND POLLING ---
                // Send frame to Python YOLO API every 1000ms (1 FPS)
                if (window.yoloInterval) clearInterval(window.yoloInterval);
                window.yoloInterval = setInterval(async () => {
                    if (!conversationActive) return;

                    const vc = document.createElement('canvas');
                    vc.width = 320;
                    vc.height = 240;
                    const ctx = vc.getContext('2d');
                    ctx.drawImage(videoElement, 0, 0, 320, 240);

                    const base64Image = vc.toDataURL('image/jpeg', 0.6);

                    try {
                        const yoloRes = await fetch("http://localhost:5000/api/analyze_frame", {
                            method: "POST",
                            headers: { "Content-Type": "application/json" },
                            body: JSON.stringify({ image: base64Image })
                        });
                        const yoloData = await yoloRes.json();

                        // Merge YOLO emotion into our expressionData object
                        if (yoloData.emotion) {
                            expressionData.emotion = yoloData.emotion;
                            expressionData.attention_level = yoloData.attention_level;
                            expressionData.emotion_score = yoloData.emotion_score;

                            // Optional: update UI visually if desired
                            console.log("YOLO Backend Update:", yoloData);
                        }
                    } catch (e) {
                        // silently ignore network errors for background polls
                    }
                }, 1000);
            };
        }
    } catch (err) {
        console.error("Webcam Error:", err);
        alert("Could not access camera/microphone.");
    }
};

// Update setupFaceMesh to capture the camera util instance
async function setupFaceMesh(videoElement) {
    if (faceMesh) {
        // If faceMesh exists, we might reuse it, but we need to ensure the camera loop is fresh
    } else {
        console.log("Initializing FaceMesh...");
        faceMesh = new FaceMesh({
            locateFile: (file) => {
                return `https://cdn.jsdelivr.net/npm/@mediapipe/face_mesh/${file}`;
            }
        });

        faceMesh.setOptions({
            maxNumFaces: 1,
            refineLandmarks: true,
            minDetectionConfidence: 0.5,
            minTrackingConfidence: 0.5
        });

        faceMesh.onResults(onResults);
    }

    // Start New Camera Utils Loop
    if (mediaPipeCamera) {
        await mediaPipeCamera.stop();
    }

    mediaPipeCamera = new Camera(videoElement, {
        onFrame: async () => {
            if (faceMesh) await faceMesh.send({ image: videoElement });
        },
        width: 640,
        height: 480
    });

    await mediaPipeCamera.start();
    console.log("FaceMesh Camera Loop Started.");
}


window.stopWebcam = async function () {
    console.log("Stopping Webcam & AI...");

    if (window.yoloInterval) {
        clearInterval(window.yoloInterval);
        window.yoloInterval = null;
    }

    // 1. Stop MediaPipe Camera Loop
    if (mediaPipeCamera) {
        await mediaPipeCamera.stop();
        mediaPipeCamera = null;
    }

    // 2. Stop Browser Stream Tracks
    if (localStream) {
        localStream.getTracks().forEach(track => track.stop());
        localStream = null;
    }

    // 3. Clear Canvas
    const canvasElement = document.getElementById('output_canvas');
    if (canvasElement) {
        const ctx = canvasElement.getContext('2d');
        ctx.clearRect(0, 0, canvasElement.width, canvasElement.height);
    }

    // 4. Reset Data
    resetExpressionData();
};

window.endCall = async function () {
    await window.stopWebcam();
    stopConversation("Call Ended"); // Stop Audio AI

    // Toggle UI: Hide Video Interface, Show Prescription View
    const videoInterface = document.querySelector('.video-interface-fullscreen');
    const prescriptionView = document.getElementById('prescription-modal');

    if (videoInterface) videoInterface.classList.add('hidden');
    if (prescriptionView) {
        prescriptionView.classList.remove('hidden');
        // Show loading state
        document.getElementById('prescription-paper').style.opacity = '0.5';
    }

    await window.generatePrescription();

    if (prescriptionView) {
        document.getElementById('prescription-paper').style.opacity = '1';
    }
};

window.closePrescription = function () {
    // Hide Prescription View
    document.getElementById('prescription-modal').classList.add('hidden');

    // Show Video Interface again (or redirect)
    // Actually, user probably wants to go back to patient info or home
    window.showPage('patient-info');
    document.querySelector('.video-interface-fullscreen').classList.remove('hidden'); // Reset for next time

    window.resetSessionData();
};

window.resetSessionData = function () {
    patientInfo = { name: '', age: '', gender: '', description: '' };
    conversationHistory = []; // Reset History
    ['p-name', 'p-age', 'p-gender', 'p-desc'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.value = '';
    });
};

window.generatePrescription = async function () {
    const expressionStats = getExpressionSummary();


    // --- STATIC DATA BINDING (Moved before API call) ---
    // Render Data Immediately
    const today = new Date().toLocaleDateString();
    const dateEl = document.getElementById('presc-date');
    if (dateEl) dateEl.textContent = `Date: ${today}`;

    // Dynamic Doctor Name & Patient Info
    if (selectedDoctor && selectedDoctor.name) {
        const docNameEl = document.getElementById('presc-doc-name');
        if (docNameEl) docNameEl.textContent = selectedDoctor.name;
    }
    const pNameEl = document.getElementById('presc-patient-name');
    if (pNameEl) pNameEl.textContent = patientInfo.name || "Unknown";

    const pAgeEl = document.getElementById('presc-patient-age');
    if (pAgeEl) pAgeEl.textContent = (patientInfo.age || "--") + " Years";

    const pSexEl = document.getElementById('presc-patient-sex');
    if (pSexEl) pSexEl.textContent = patientInfo.gender || "--";

    try {
        const response = await fetch("http://localhost:5000/api/generate_prescription", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                patient_info: patientInfo,
                history: conversationHistory,
                expression_data: expressionStats
            })
        });

        const data = await response.json();

        // Strict UI Mapping
        const diagCond = document.getElementById('presc-diagnosis-cond');
        const suggCond = document.getElementById('presc-suggestion');
        const motivCond = document.getElementById('presc-motivation');
        const tipsCond = document.getElementById('presc-tips');

        if (data.diagnosis) diagCond.textContent = data.diagnosis;
        if (data.suggestion) suggCond.textContent = data.suggestion;
        if (data.motivation) motivCond.textContent = data.motivation;
        if (data.tips) tipsCond.textContent = data.tips;

    } catch (err) {
        console.error("Prescription Generation Failed:", err);
        // Fallback: Show empty/default fields so the prescription still "appears"
        document.getElementById('presc-diagnosis-cond').textContent = "Consultation Ended\nData pending sync.";
        document.getElementById('presc-suggestion').textContent = "Follow general wellness practices.";
        document.getElementById('presc-motivation').textContent = "Take care of yourself.";
        document.getElementById('presc-tips').textContent = "Rest and hydration.";
    }
};

window.downloadPrescription = function () {
    const element = document.getElementById('prescription-paper');

    // html2canvas options for better quality
    html2canvas(element, {
        scale: 2, // High resolution
        useCORS: true,
        backgroundColor: '#ffffff'
    }).then(canvas => {
        // Convert to Image URL
        const image = canvas.toDataURL("image/jpeg", 1.0);

        // Trigger Download
        const link = document.createElement('a');
        link.download = `Prescription-${patientInfo.name || 'Patient'}.jpg`;
        link.href = image;
        link.click();
    });
};

window.toggleMic = function () {
    const btn = document.getElementById('mic-btn');
    if (!btn) return;

    btn.classList.toggle('off');
    const isMuted = btn.classList.contains('off');

    // Handle Local Stream Muting (redundant if audio:false, but good for safety)
    if (localStream) {
        const audioTrack = localStream.getAudioTracks()[0];
        if (audioTrack) audioTrack.enabled = !isMuted;
    }

    // Handle Speech Recognition Muting
    if (isMuted) {
        console.log("Mic Muted: Stopping recognition...");
        if (recognition) {
            try { recognition.abort(); } catch (e) { }
        }
    } else {
        console.log("Mic Unmuted: Ready for next cycle.");
        // If we are in a conversation and idle, restart
        if (conversationActive && aiState === AI_STATES.IDLE) {
            restartListening();
        }
    }

    const icon = btn.querySelector('i');
    if (icon) {
        if (isMuted) {
            icon.classList.remove('fa-microphone');
            icon.classList.add('fa-microphone-slash');
        } else {
            icon.classList.remove('fa-microphone-slash');
            icon.classList.add('fa-microphone');
        }
    }
};

window.toggleVideo = function () {
    const btn = document.getElementById('video-btn');
    btn.classList.toggle('off');
    if (localStream) {
        const videoTrack = localStream.getVideoTracks()[0];
        if (videoTrack) videoTrack.enabled = !btn.classList.contains('off');
    }
    const icon = btn.querySelector('i');
    btn.classList.contains('off') ?
        (icon.classList.remove('fa-video'), icon.classList.add('fa-video-slash')) :
        (icon.classList.remove('fa-video-slash'), icon.classList.add('fa-video'));
};

// Ensure voices are loaded
window.speechSynthesis.getVoices();
if (window.speechSynthesis.onvoiceschanged !== undefined) {
    window.speechSynthesis.onvoiceschanged = () => window.speechSynthesis.getVoices();
}

// --- Safe Initialization & Event Check ---
document.addEventListener('DOMContentLoaded', () => {
    // 1. Fix: Bind Choose Doctor Button Programmatically
    const btnChooseDoctor = document.getElementById('btn-choose-doctor');
    if (btnChooseDoctor) {
        btnChooseDoctor.addEventListener('click', () => {
            console.log("Choose Doctor Clicked");
            window.showPage('doctor-selection');
        });
    } else {
        console.warn("Choose Doctor button (btn-choose-doctor) not found in DOM.");
    }

    // 2. Initialize App
    setTimeout(() => {
        try {
            console.log("Initializing App...");
            loadEnv();
            initSpeechRecognition(); // ONLY initialize ONCE globally on page load
        } catch (err) {
            console.error("App Initialization Error:", err);
        }
    }, 500);
});
