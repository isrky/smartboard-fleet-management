// Combine two phone screenshots side by side with labels. Run with:
//   xcrun swift mobile/scripts/combine.swift left.png right.png out.png "Android" "iOS"
import AppKit
import Foundation

let args = CommandLine.arguments
guard args.count >= 6 else {
	fputs("usage: combine.swift left.png right.png out.png leftLabel rightLabel\n", stderr)
	exit(1)
}
let left = NSImage(contentsOfFile: args[1])
let right = NSImage(contentsOfFile: args[2])
guard let left, let right else {
	fputs("cannot read screenshots\n", stderr)
	exit(1)
}

let targetHeight: CGFloat = 1180
let gap: CGFloat = 26
let margin: CGFloat = 24
let labelHeight: CGFloat = 44

func scaledSize(_ image: NSImage) -> NSSize {
	let ratio = targetHeight / image.size.height
	return NSSize(width: round(image.size.width * ratio), height: targetHeight)
}

let leftSize = scaledSize(left)
let rightSize = scaledSize(right)
let width = margin * 2 + leftSize.width + gap + rightSize.width
let height = margin * 2 + labelHeight + targetHeight

let rep = NSBitmapImageRep(
	bitmapDataPlanes: nil,
	pixelsWide: Int(width),
	pixelsHigh: Int(height),
	bitsPerSample: 8,
	samplesPerPixel: 4,
	hasAlpha: true,
	isPlanar: false,
	colorSpaceName: .deviceRGB,
	bytesPerRow: 0,
	bitsPerPixel: 0
)!
rep.size = NSSize(width: width, height: height)
NSGraphicsContext.saveGraphicsState()
NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)
NSColor(calibratedWhite: 0.08, alpha: 1).setFill()
NSRect(x: 0, y: 0, width: width, height: height).fill()

let labelAttrs: [NSAttributedString.Key: Any] = [
	.font: NSFont.systemFont(ofSize: 17, weight: .semibold),
	.foregroundColor: NSColor(calibratedWhite: 0.92, alpha: 1)
]

func draw(_ image: NSImage, at x: CGFloat, label: String) {
	let text = NSAttributedString(string: label, attributes: labelAttrs)
	let textSize = text.size()
	text.draw(at: NSPoint(x: x, y: height - margin - textSize.height))
	let imageRect = NSRect(
		x: x,
		y: margin,
		width: x == margin ? leftSize.width : rightSize.width,
		height: targetHeight
	)
	image.draw(in: imageRect, from: .zero, operation: .copy, fraction: 1)
	NSColor(calibratedWhite: 0.24, alpha: 1).setStroke()
	let border = NSBezierPath(rect: imageRect)
	border.lineWidth = 1
	border.stroke()
}

draw(left, at: margin, label: args[4])
draw(right, at: margin + leftSize.width + gap, label: args[5])

NSGraphicsContext.restoreGraphicsState()
guard let data = rep.representation(using: .png, properties: [:]) else {
	fputs("cannot encode PNG\n", stderr)
	exit(1)
}
try data.write(to: URL(fileURLWithPath: args[3]))
