// Split a PDF into parts, each at most a byte limit, by whole pages (PDFKit, lossless).
// swiftc -O scripts/pdf-split.swift -o /tmp/pdf-split && /tmp/pdf-split in.pdf outPrefix [maxBytes]
// Prints one line per part: "<file>\t<firstPage>-<lastPage>". Used by scripts/kitchen-docs-import.js.
import Foundation
import PDFKit

let a = CommandLine.arguments
guard a.count >= 3, let src = PDFDocument(url: URL(fileURLWithPath: a[1])) else { FileHandle.standardError.write("usage: pdf-split in.pdf outPrefix [maxBytes]\n".data(using: .utf8)!); exit(1) }
let maxBytes = a.count > 3 ? Int(a[3])! : 2_900_000
func build(_ r: Range<Int>) -> Data {
  let d = PDFDocument()
  for (i, p) in r.enumerated() { d.insert(src.page(at: p)!.copy() as! PDFPage, at: i) }
  return d.dataRepresentation()!
}
var start = 0, part = 1
while start < src.pageCount {
  var end = start + 1
  var data = build(start..<end)
  if data.count > maxBytes { FileHandle.standardError.write("page \(start + 1) alone is over the limit\n".data(using: .utf8)!); exit(2) }
  while end < src.pageCount { let next = build(start..<(end + 1)); if next.count > maxBytes { break }; data = next; end += 1 }
  let out = "\(a[2])-part\(part).pdf"
  try! data.write(to: URL(fileURLWithPath: out))
  print("\(out)\t\(start + 1)-\(end)")
  start = end; part += 1
}
