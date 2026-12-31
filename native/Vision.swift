import Foundation
import ImageIO
import CoreImage
import Vision

// Short-lived workers isolate the vision model's memory footprint from the UI.
private struct Problem: LocalizedError {
    let errorDescription: String?
    init(_ text: String) { errorDescription = text }
}

private func load(_ path: String) throws -> CGImage {
    let file = URL(fileURLWithPath: path)
    let props = try file.resourceValues(forKeys: [.isRegularFileKey])
    guard props.isRegularFile == true,
          let source = CGImageSourceCreateWithURL(file as CFURL, nil) else {
        throw Problem("无法打开这张图片，请选择可读的图片文件。")
    }
    let options: [CFString: Any] = [
        kCGImageSourceCreateThumbnailFromImageAlways: true,
        kCGImageSourceCreateThumbnailWithTransform: true,
        kCGImageSourceThumbnailMaxPixelSize: 3072
    ]
    guard let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary) else {
        throw Problem("图片解码失败，请更换 JPG 或 PNG 图片。")
    }
    return image
}

private func recognize(_ handler: VNImageRequestHandler) throws {
    let request = VNRecognizeTextRequest()
    request.recognitionLevel = .accurate
    request.recognitionLanguages = ["zh-Hans", "en-US", "zh-Hant"]
    request.usesLanguageCorrection = true
    try handler.perform([request])
    let lines = (request.results ?? []).compactMap {
        $0.topCandidates(1).first?.string.trimmingCharacters(in: .whitespacesAndNewlines)
    }.filter { !$0.isEmpty }
    // An empty detection is a valid result and is different from a nonzero exit.
    FileHandle.standardOutput.write(Data(lines.joined(separator: "\n").utf8))
}

private func isolate(_ handler: VNImageRequestHandler, output: URL) throws {
    guard #available(macOS 14.0, *) else { throw Problem("本机主体抠图需要 macOS 14 或更高版本。") }
    let request = VNGenerateForegroundInstanceMaskRequest()
    try handler.perform([request])
    guard let observation = request.results?.first, !observation.allInstances.isEmpty else {
        throw Problem("未检测到商品主体，请选择轮廓更清楚的照片。")
    }
    let buffer = try observation.generateMaskedImage(
        ofInstances: observation.allInstances, from: handler, croppedToInstancesExtent: false)
    guard let data = CIContext(options: [.cacheIntermediates: false]).pngRepresentation(
        of: CIImage(cvPixelBuffer: buffer), format: .RGBA8,
        colorSpace: CGColorSpace(name: CGColorSpace.sRGB)!) else {
        throw Problem("无法生成透明底商品图。")
    }
    try data.write(to: output, options: .atomic)
}

@main
private enum VisionWorker {
    static func main() {
        do {
            let args = Array(CommandLine.arguments.dropFirst())
            guard (args.count == 2 && args[0] == "ocr") ||
                  (args.count == 3 && args[0] == "cutout") else {
                throw Problem("用法：vision ocr 输入图片 或 vision cutout 输入图片 输出文件")
            }
            let handler = VNImageRequestHandler(cgImage: try load(args[1]), options: [:])
            if args[0] == "ocr" {
                try recognize(handler)
            } else {
                let output = URL(fileURLWithPath: args[2]).resolvingSymlinksInPath()
                guard output != URL(fileURLWithPath: args[1]).resolvingSymlinksInPath() else {
                    throw Problem("输入文件和输出文件不能相同。")
                }
                try isolate(handler, output: output)
            }
        } catch {
            FileHandle.standardError.write(Data((error.localizedDescription + "\n").utf8))
            exit(1)
        }
    }
}
