"""Synthetic source documents for the local text recognition tests."""
import subprocess


def make_media(folder):
    script = """
ObjC.import("AppKit")
function run(args) {
    const img = $.NSImage.alloc.initWithSize($.NSMakeSize(900,180))
    img.lockFocus
    $.NSColor.whiteColor.set
    $.NSRectFill($.NSMakeRect(0,0,900,180))
    const attr = $.NSDictionary.dictionaryWithObjectForKey($.NSFont.systemFontOfSize(68), $.NSFontAttributeName)
    $('調査結果 Survey 2026').drawAtPointWithAttributes($.NSMakePoint(45,50), attr)
    img.unlockFocus
    const rep = $.NSBitmapImageRep.imageRepWithData(img.TIFFRepresentation)
    rep.representationUsingTypeProperties(4,{}).writeToFileAtomically(args[0],true)
}
"""
    image = folder / "survey.png"
    subprocess.run(["/usr/bin/osascript", "-l", "JavaScript", "-e", script, str(image)], check=True)
    for fmt, name in (("pdf", "scan.pdf"), ("jpeg", "photo.jpg")):
        subprocess.run(["/usr/bin/sips", "-s", "format", fmt, str(image), "--out", str(folder/name)],
                       check=True, stdout=subprocess.DEVNULL)
