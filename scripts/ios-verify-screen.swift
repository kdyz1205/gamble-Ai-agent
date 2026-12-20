import Foundation
import Vision

// A screenshot alone can show a launch screen, a login wall or the offline
// page. Require the real Quest action on the screen after native launch.
let image = URL(fileURLWithPath: CommandLine.arguments[1])
let recognition = VNRecognizeTextRequest()
recognition.recognitionLevel = .accurate
recognition.recognitionLanguages = ["en-US", "zh-Hans"]
try VNImageRequestHandler(url: image, options: [:]).perform([recognition])
let lines = (recognition.results ?? []).compactMap { $0.topCandidates(1).first?.string }
print(lines.joined(separator: "\n"))
let text = lines.joined().lowercased().filter { $0.isLetter }
guard text.contains("startaquest") || text.contains("创建quest") else { exit(1) }
