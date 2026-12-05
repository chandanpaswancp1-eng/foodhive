// Prints the text macOS Vision reads in a picture or a PDF (first 2 pages).
// Used by scripts/hr-docs-import.js to find expiry dates; local only, the
// text never leaves the machine and the import keeps only the dates.
//   swift scripts/ocr-vision.swift <file>
import Foundation
import Vision
import PDFKit
import AppKit

func cgImages(_ path: String) -> [CGImage] {
  let url = URL(fileURLWithPath: path)
  if path.lowercased().hasSuffix(".pdf") {
    guard let doc = PDFDocument(url: url) else { return [] }
    var out: [CGImage] = []
    for i in 0..<min(doc.pageCount, 2) {
      guard let page = doc.page(at: i) else { continue }
      let box = page.bounds(for: .mediaBox)
      let scale: CGFloat = 2.5
      let size = NSSize(width: box.width * scale, height: box.height * scale)
      let img = page.thumbnail(of: size, for: .mediaBox)
      var rect = NSRect(origin: .zero, size: img.size)
      if let cg = img.cgImage(forProposedRect: &rect, context: nil, hints: nil) { out.append(cg) }
    }
    return out
  }
  guard let img = NSImage(contentsOf: url) else { return [] }
  var rect = NSRect(origin: .zero, size: img.size)
  if let cg = img.cgImage(forProposedRect: &rect, context: nil, hints: nil) { return [cg] }
  return []
}

let args = CommandLine.arguments
guard args.count > 1 else { FileHandle.standardError.write("usage: ocr-vision.swift <file>\n".data(using: .utf8)!); exit(1) }
for cg in cgImages(args[1]) {
  let req = VNRecognizeTextRequest()
  req.recognitionLevel = .accurate
  req.usesLanguageCorrection = false
  try? VNImageRequestHandler(cgImage: cg, options: [:]).perform([req])
  for obs in req.results ?? [] {
    if let t = obs.topCandidates(1).first { print(t.string) }
  }
}
