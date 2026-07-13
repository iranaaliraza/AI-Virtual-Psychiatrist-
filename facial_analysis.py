import os
import cv2
import json
import time
import numpy as np
from ultralytics import YOLO

class FacialBehaviorAnalyzer:
    def __init__(self, face_model_path=None, emotion_model_path=None):
        """
        Initializes the lightweight YOLO models for face and emotion detection.
        Using nano versions (yolov8n) for real-time low-latency inference.
        Note: You will need corresponding trained .pt files.
        """
        # Safely resolve path to backend folder where the model is stored
        base_dir = os.path.dirname(os.path.abspath(__file__))
        default_model_path = os.path.join(base_dir, 'backend', 'yolov8n-emotion.pt')
        
        face_model_path = face_model_path or default_model_path
        emotion_model_path = emotion_model_path or default_model_path

        # Load YOLOv8 nano models to ensure fast inference on CPU/Edge devices
        try:
            self.face_detector = YOLO(face_model_path)
            # Assuming you have a YOLO model trained on emotion classes, 
            # or you can use a lightweight classifier on the cropped face.
            self.emotion_classifier = YOLO(emotion_model_path) 
        except Exception as e:
            print(f"Warning: Models not found, running in structural mock mode for testing. {e}")
            self.face_detector = None
            self.emotion_classifier = None
            
        # Emotion scoring mapping (Example mapping 1-10 scale)
        self.emotion_scores = {
            "happy": 9.0,
            "neutral": 7.0,
            "stressed": 4.0,
            "sad": 3.0,
            "angry": 2.0
        }

    def analyze_frame(self, frame):
        """
        Analyzes a single frame for face, emotion, and attention level.
        Returns the structured JSON summary.
        """
        start_time = time.time()
        
        # Default fallback values
        result = {
            "emotion": "neutral",
            "confidence": 0.0,
            "attention_level": "low",
            "emotion_score": 7.0
        }

        if self.face_detector is None:
            # Mocking output for structure demonstration if models aren't loaded
            time.sleep(0.05) # simulate latency
            return self._format_output("sad", 0.87, "high")

        # 1. Detect Face
        # optimize inference: imgsz=320 is faster than 640
        face_results = self.face_detector.predict(frame, imgsz=320, conf=0.5, verbose=False)
        
        if not face_results or len(face_results[0].boxes) == 0:
            return result # No face detected
            
        # Get primary face (largest bounding box)
        box = face_results[0].boxes[0]
        x1, y1, x2, y2 = map(int, box.xyxy[0])
        face_crop = frame[y1:y2, x1:x2]
        
        # Calculate attention (basic heuristic: face size and confidence)
        face_area = (x2 - x1) * (y2 - y1)
        frame_area = frame.shape[0] * frame.shape[1]
        attention = "high" if (face_area / frame_area) > 0.05 else "low"

        # 2. Detect Emotion
        if face_crop.size != 0:
            emo_results = self.emotion_classifier.predict(face_crop, imgsz=160, verbose=False)
            if emo_results and len(emo_results[0].probs) > 0:
                # Get highest probability emotion
                probs = emo_results[0].probs
                top_class_idx = probs.top1
                emotion_label = emo_results[0].names[top_class_idx]
                confidence = float(probs.top1conf)
                
                return self._format_output(emotion_label, confidence, attention)

        return result

    def _format_output(self, emotion, confidence, attention):
        """Structures output to strictly match requirements."""
        # Normalize emotion to required exact strings if needed
        emotion = emotion.lower()
        if emotion not in self.emotion_scores:
            emotion = "neutral"
            
        score = self.emotion_scores[emotion]
        
        # Penalize score slightly if attention is low
        if attention == "low":
            score = max(1.0, score - 1.5)
            
        return {
            "emotion": emotion,
            "confidence": round(confidence, 2),
            "attention_level": attention,
            "emotion_score": round(score, 1)
        }

if __name__ == "__main__":
    # Test the module
    analyzer = FacialBehaviorAnalyzer()
    dummy_frame = np.zeros((480, 640, 3), dtype=np.uint8)
    output = analyzer.analyze_frame(dummy_frame)
    print("YOLO Output:")
    print(json.dumps(output, indent=2))
