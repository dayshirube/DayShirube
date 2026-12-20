import Foundation
import PDFKit

struct CellRow: Encodable {
    let whole: String
    let outgoing: String
    let incoming: String
    let balance: String
    let page: Int
}

func extract(_ path: String) throws -> [CellRow] {
    func invalid(_ why: String) -> NSError { NSError(domain:"Statement",code:1,userInfo:[NSLocalizedDescriptionKey:why]) }
    guard let pdf = PDFDocument(url: URL(fileURLWithPath:path)) else { throw invalid("PDFを開けません") }
    let year = try NSRegularExpression(pattern:"[0-9]{4}年")
    var result = [CellRow]()
    for n in 0..<pdf.pageCount {
        guard let page = pdf.page(at:n), let source = page.string, !source.isEmpty else { throw invalid("文字を読み取れないページがあります") }
        let text = source as NSString
        let bounds = page.bounds(for:.mediaBox)
        guard abs(bounds.width - 595) < 3, source.contains("差引残高") else { throw invalid("印刷レイアウトを確認してください（p.\(n+1)）") }
        let range = NSRange(location:0,length:text.length)
        let anchors = year.matches(in:source,range:range).compactMap { match -> CGFloat? in
            guard let box = page.selection(for:match.range)?.bounds(for:page) else {return nil}
            return (77...87).contains(box.minX) ? box.midY : nil
        }.sorted(by:>)
        guard !anchors.isEmpty else { throw invalid("取引日が見つかりません（p.\(n+1)）") }
        for (i,anchor) in anchors.enumerated() {
            let center = anchor - 6.5
            let top = i == 0 ? center+19 : (anchors[i-1]-6.5 + center)/2
            let bottom = i+1 == anchors.count ? center-19 : (anchors[i+1]-6.5 + center)/2
            func cell(_ start:CGFloat,_ end:CGFloat) -> String {
                let rect=CGRect(x:start,y:bottom,width:end-start,height:top-bottom)
                return page.selection(for:rect)?.string ?? ""
            }
            result.append(CellRow(whole: cell(72, 470), outgoing: cell(122, 198), incoming: cell(199, 267), balance: cell(398, 471), page: n + 1))
        }
    }
    return result
}
do {
    let rows = try extract(CommandLine.arguments[1])
    FileHandle.standardOutput.write(try JSONEncoder().encode(rows))
} catch {
    FileHandle.standardError.write(Data((error.localizedDescription+"\n").utf8))
    exit(1)
}
