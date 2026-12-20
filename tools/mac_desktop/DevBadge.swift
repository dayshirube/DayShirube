// Draws a "DEV" band over the app icon for DayShirube Dev (tools/dev_app.py): DevBadge.swift <in.png> <out.png>
import AppKit

let a = CommandLine.arguments
guard a.count == 3, let source = NSImage(contentsOfFile: a[1]),
      let bitmap = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: 256, pixelsHigh: 256, bitsPerSample: 8, samplesPerPixel: 4,
                                    hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)
else { FileHandle.standardError.write("usage: DevBadge.swift <in.png> <out.png>\n".data(using: .utf8)!); exit(1) }

NSGraphicsContext.saveGraphicsState()
NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: bitmap)
source.draw(in: NSRect(x: 0, y: 0, width: 256, height: 256))
let band = NSRect(x: 38, y: 14, width: 180, height: 76)
NSColor(srgbRed: 0.85, green: 0.33, blue: 0.10, alpha: 1).setFill()
NSBezierPath(roundedRect: band, xRadius: 38, yRadius: 38).fill()
let text = NSAttributedString(string: "DEV", attributes: [.font: NSFont.systemFont(ofSize: 56, weight: .heavy), .foregroundColor: NSColor.white, .kern: 3])
let size = text.size()
text.draw(at: NSPoint(x: band.midX - size.width / 2, y: band.midY - size.height / 2))
NSGraphicsContext.restoreGraphicsState()
try bitmap.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: a[2]))
