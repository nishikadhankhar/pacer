import express from "express";
import path from "path";
import dotenv from "dotenv";
import { GoogleGenAI, Type } from "@google/genai";
import { createServer as createViteServer } from "vite";

dotenv.config();

const app = express();
const PORT = 3000;

app.use(express.json({ limit: "5mb" }));

// Initialize Gemini API
const apiKey = process.env.GEMINI_API_KEY;
const ai = apiKey
  ? new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          "User-Agent": "aistudio-build",
        },
      },
    })
  : null;

// Helper to call Gemini with fallback models and retry mechanism
async function generateContentWithFallback(params: {
  contents: any;
  config: any;
}) {
  if (!ai) {
    throw new Error("Gemini API is not configured. Please set GEMINI_API_KEY.");
  }

  const modelsToTry = [
    "gemini-3.5-flash",
    "gemini-3.1-flash-lite",
    "gemini-flash-latest"
  ];

  let lastError = null;

  for (const model of modelsToTry) {
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        console.log(`Attempting Gemini API call with model: ${model} (attempt ${attempt}/2)`);
        const response = await ai.models.generateContent({
          model,
          contents: params.contents,
          config: params.config,
        });
        
        if (response.text) {
          console.log(`Gemini API call succeeded with model: ${model}`);
          return response;
        }
        
        throw new Error(`Empty response from model: ${model}`);
      } catch (error: any) {
        lastError = error;
        console.warn(`Error using model ${model} (attempt ${attempt}/2):`, error.message || error);
        
        // Wait 500ms before next retry or model switch
        await new Promise((resolve) => setTimeout(resolve, 500));
      }
    }
  }

  throw lastError || new Error("Failed to generate content with all fallback models");
}

// API Route for Task Parsing and Re-ranking
app.post("/api/parse-tasks", async (req, res) => {
  try {
    const { inputText, currentTasks, localTimeStr } = req.body;

    if (!inputText || typeof inputText !== "string") {
      return res.status(400).json({ error: "Input text is required" });
    }

    if (!ai) {
      return res.status(500).json({
        error: "Gemini API is not configured. Please set GEMINI_API_KEY.",
      });
    }

    const prompt = `
You are Pacer AI, an advanced personal productivity system that analyzes and schedules tasks.
Analyze this free-text command: "${inputText}"
Current Date and Time: ${localTimeStr}

Existing Tasks:
${JSON.stringify(currentTasks || [], null, 2)}

Your goals:
1. Parse any new tasks mentioned in the input command. For each task:
   - Extrapolate a concise and actionable "title" (e.g. "Submit assignments", "Interview preparation").
   - Resolve the exact "deadline" as an ISO 8601 datetime string. Interpret relative days/times (e.g. "friday", "tomorrow", "tuesday 10am") based on the current local time: ${localTimeStr}. If no specific time is given, set it to 23:59:59 of that day. If no deadline is specified, infer a reasonable timeframe based on the description or default to 2 days from now.
   - Assign a "category" (e.g., "Work", "Personal", "Study", "Finance", "Health", "General").
   - Estimate the effort in minutes as "estimatedMinutes" (e.g., 30, 45, 120). Use 30 as a default if unspecified.
   - Give each new task a temporary ID string starting with "temp-0", "temp-1", etc.

2. Perform a multi-factor re-ranking of ALL pending tasks (the newly parsed tasks AND the existing pending tasks).
   - Evaluate each pending task's Urgency (time to deadline), Effort (estimatedMinutes), and Stakes (consequences of missing it).
   - Assign a "priority" ('high', 'medium', 'low'). High priority is for immediate urgency or high stakes. Medium is for moderately urgent or medium effort. Low is for non-urgent tasks.
   - Assign an absolute "rank" (0-based integer, where 0 is the single most critical task to do first, 1 is second, etc.). There must be no duplicate ranks among pending tasks.
   - Formulate a clear, one-line "reason" (max 80 characters) explaining why this task is at this rank/priority. E.g. "Due tomorrow, high stakes preparation needed." or "Quick personal task to maintain momentum."

3. Generate a single highly proactive "what to do right now" "nudge" string.
   - It must reference the current highest priority/ranked task.
   - It must speak to action, energy, and leveraging "free time", rather than being a passive alarm.
   - E.g. "You've got a clear runway before Tuesday. Knock out that assignment draft today to protect your weekend!"

Return the response in strict JSON format matching the schema.
`;

    const schema = {
      type: Type.OBJECT,
      properties: {
        newTasks: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              id: { type: Type.STRING, description: "Temporary ID like temp-0, temp-1" },
              title: { type: Type.STRING },
              deadline: { type: Type.STRING, description: "ISO 8601 datetime string" },
              category: { type: Type.STRING },
              estimatedMinutes: { type: Type.INTEGER },
            },
            required: ["id", "title", "deadline", "category", "estimatedMinutes"],
          },
        },
        reRankedAll: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              id: { type: Type.STRING, description: "Existing task ID or temporary ID" },
              priority: { type: Type.STRING, enum: ["high", "medium", "low"] },
              rank: { type: Type.INTEGER },
              reason: { type: Type.STRING },
            },
            required: ["id", "priority", "rank", "reason"],
          },
        },
        nudge: { type: Type.STRING, description: "Actionable, proactive nudge" },
      },
      required: ["newTasks", "reRankedAll", "nudge"],
    };

    const response = await generateContentWithFallback({
      contents: prompt,
      config: {
        responseMimeType: "application/json",
        responseSchema: schema,
      },
    });

    const resultText = response.text;
    if (!resultText) {
      throw new Error("No response received from Gemini");
    }

    const data = JSON.parse(resultText);
    res.json(data);
  } catch (error: any) {
    console.error("Gemini Parse Error:", error);
    res.status(500).json({ error: error.message || "Failed to parse tasks" });
  }
});

// Configure Vite or Static Files
async function setupServer() {
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), "dist");
    app.use(express.static(distPath));
    app.get("*", (req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

setupServer();
