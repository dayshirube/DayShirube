import AppKit
import PDFKit

struct Table: Decodable {
    let title: String
    let headers: [String]
    let weights: [CGFloat]
    let numeric: [Int]
    let rows: [[String]]
}
struct Annual: Decodable { let year: Int; let tables: [Table] }
let annual = try JSONDecoder().decode(Annual.self, from: FileHandle.standardInput.readDataToEndOfFile())
let url = URL(fileURLWithPath: CommandLine.arguments[1])
var paper = CGRect(x: 0, y: 0, width: 842, height: 595)
guard let pdf = CGContext(url as CFURL, mediaBox: &paper, nil) else { exit(1) }
let ink = NSColor(srgbRed: 0.08, green: 0.18, blue: 0.25, alpha: 1)
let teal = NSColor(srgbRed: 0.0, green: 0.39, blue: 0.37, alpha: 1)
let tint = NSColor(srgbRed: 0.89, green: 0.96, blue: 0.94, alpha: 1)
let stripe = NSColor(white: 0.965, alpha: 1)
var page = 0

func band(_ y: CGFloat, _ height: CGFloat, _ color: NSColor) {
    pdf.setFillColor(color.cgColor)
    pdf.fill(CGRect(x: 32, y: y, width: 778, height: height))
}
@discardableResult
func label(_ text: String, _ x: CGFloat, _ y: CGFloat, _ width: CGFloat,
           size: CGFloat = 8.5, right: Bool = false, bold: Bool = false,
           color: NSColor = ink, measure: Bool = false) -> CGFloat {
    let style = NSMutableParagraphStyle()
    style.lineBreakMode = .byCharWrapping
    style.alignment = right ? .right : .left
    let font = NSFont.systemFont(ofSize: size, weight: bold ? .semibold : .regular)
    let attrs: [NSAttributedString.Key: Any] = [.font: font, .paragraphStyle: style, .foregroundColor: color]
    let rect = (text as NSString).boundingRect(with: CGSize(width: width, height: 1000),
        options: [.usesLineFragmentOrigin, .usesFontLeading], attributes: attrs)
    let height = ceil(rect.height) + 2
    if !measure {
        (text as NSString).draw(in: NSRect(x: x, y: y, width: width, height: height), withAttributes: attrs)
    }
    return height
}
func begin(_ table: Table) {
    page += 1
    pdf.beginPDFPage(nil)
    NSGraphicsContext.saveGraphicsState()
    pdf.translateBy(x: 0, y: 595)
    pdf.scaleBy(x: 1, y: -1)
    NSGraphicsContext.current = NSGraphicsContext(cgContext: pdf, flipped: true)
    band(20, 3, teal)
    label(table.title, 32, 32, 350, size: 18, bold: true)
    label("DayShirube    /    会計帳簿      \(annual.year) 年分     ・     全 \(table.rows.count) 行",
          398, 40, 412, size: 10, right: true, bold: true, color: teal)
    band(66, 24, ink)
    band(551, 1, teal)
    label("金額単位　円　　主要項目を掲載。省略された文字や変更前の内容は同梱のCSVで確認できます。", 32, 561, 650, size: 9)
    label("P.  \(page)", 700, 560, 110, size: 10, right: true, bold: true, color: teal)
}
func end() {
    NSGraphicsContext.restoreGraphicsState()
    pdf.endPDFPage()
}
for table in annual.tables {
    let widths = table.weights.map { 778 * $0 / table.weights.reduce(0,+) }
    func row(_ values: [String], _ y: CGFloat, header: Bool = false, measure: Bool = false) -> CGFloat {
        var x: CGFloat = 32, height: CGFloat = 12
        for (i, value) in values.enumerated() {
            height = max(height, label(value, x+4, y+5, widths[i]-8, right: table.numeric.contains(i),
                bold: header || values.first == "合計", color: header ? .white : ink, measure: measure))
            x += widths[i]
        }
        return height + 9
    }
    begin(table)
    _ = row(table.headers, 66, header: true)
    var y: CGFloat = 90
    if table.rows.isEmpty { label("対象データなし", 36, 103, 300) }
    for (index, values) in table.rows.enumerated() {
        let height = row(values, y, measure: true)
        guard height <= 455 else { exit(2) }
        if y + height > 545 {
            end()
            begin(table)
            _ = row(table.headers, 66, header: true)
            y = 90
        }
        if values.first == "合計" { band(y, height, tint) }
        else if index % 2 == 1 { band(y, height, stripe) }
        _ = row(values, y)
        y += height
    }
    end()
}
pdf.closePDF()
guard let doc = PDFDocument(url: url), doc.pageCount == page else { exit(3) }
