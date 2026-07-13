import datetime

class DiagnosticEngine:
    def __init__(self):
        # Weights defined by requirements
        self.LLAMA_WEIGHT = 0.70
        self.FACIAL_WEIGHT = 0.30

    def compute_final_score(self, llama_sentiment_score, facial_emotion_score):
        """
        Calculates the weighted final score.
        Scores should be normalized to a 1-10 scale.
        """
        final_score = (llama_sentiment_score * self.LLAMA_WEIGHT) + \
                      (facial_emotion_score * self.FACIAL_WEIGHT)
        return round(final_score, 2)

    def generate_prescription_report(self, patient_name, final_score, llama_analysis, facial_data):
        """
        Generates the prescription strictly adhering to the prompt's formatting rules.
        """
        date_str = datetime.datetime.now().strftime("%B %d, %Y - %I:%M %p")
        emotion = facial_data.get("emotion", "neutral")
        
        # Interpret the final score (assuming 1-10 scale where 10 is very stable/positive)
        is_normal = final_score >= 7.0
        
        # Section 1: Diagnosis (Strictly 3 lines, clinical wording, no disease names)
        if is_normal:
            diagnosis_lines = [
                "1. Patient presents with cognitive and emotional stability.",
                "2. Thought processes remain organized with appropriate affect.",
                "3. No significant markers of psychological distress observed during the session."
            ]
        else:
            diagnosis_lines = [
                "1. Patient exhibits signs of elevated cognitive load and mood dysregulation.",
                "2. Communication patterns indicate underlying emotional fatigue.",
                "3. Observable variations in affective reactivity and executive functioning."
            ]

        # Section 2: Suggestion (3 lines + 2 lines motivation)
        suggestion_lines = [
            f"1. Based on the {emotion} facial expressions noted, incorporate grounding exercises daily.",
            "2. Ensure consistent sleep hygiene and maintain a predictable daily routine.",
            "3. Engage in structured wind-down activities 30 minutes before resting."
        ]
        
        motivation_lines = [
            "Your commitment to improving your well-being is a strong step forward.",
            "Consistent small changes build the foundation for long-term emotional resilience."
        ]

        # Section 3: Safe Tips
        safe_tips = [
            "• Practice the 4-7-8 breathing technique when feeling overwhelmed.",
            "• Stay adequately hydrated and limit caffeine intake after 2 PM.",
            "• Allocate 10-15 minutes daily for screen-free mindfulness."
        ]

        # Assemble Report Dict
        return {
            "diagnosis": "\n".join(diagnosis_lines),
            "suggestion": "\n".join(suggestion_lines),
            "motivation": "\n".join(motivation_lines),
            "tips": "\n".join(safe_tips),
            "final_score": final_score,
            "date": date_str
        }

if __name__ == "__main__":
    engine = DiagnosticEngine()
    
    # Mock Data
    llama_score = 4.5 # Out of 10
    facial_data = {
      "emotion": "sad",
      "confidence": 0.87,
      "attention_level": "low",
      "emotion_score": 3.0
    }
    
    # Process
    final = engine.compute_final_score(llama_score, facial_data["emotion_score"])
    report_dict = engine.generate_prescription_report("John Doe", final, "Exhibited negative framing.", facial_data)
    
    import json
    print(json.dumps(report_dict, indent=2))
