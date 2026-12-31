import AppKit
import WebKit

// Private WebKit surfaces with no desktop file bridge or shared browsing data.
@main enum TeamWindow {
 @MainActor static func main() async {
  let app = NSApplication.shared
  app.setActivationPolicy(.prohibited)
  let args=CommandLine.arguments
  guard args.count==4, let url=URL(string:args[1]),url.host=="127.0.0.1" else {exit(2)}
  let size=NSSize(width:1280,height:810)
  let rect=NSRect(origin:.zero,size:size)
  let pass=UUID().uuidString
  var windows:[NSWindow]=[]
  let pages=(0...2).map { _ -> WKWebView in
    let config=WKWebViewConfiguration()
    config.websiteDataStore = .nonPersistent()
    let w=NSWindow(contentRect:rect,styleMask:.borderless,backing:.buffered,defer:false)
    let v=WKWebView(frame:rect,configuration:config)
    w.contentView=v
    windows.append(w)
    return v
  }
  do {
    let operations=try JSONSerialization.jsonObject(with:Data(contentsOf:URL(fileURLWithPath:args[2]))) as! [[String:Any]]
    let cfg=WKSnapshotConfiguration()
    cfg.rect=rect
    for op in operations {
     let v=pages[op["user"] as! Int]
     let title=op["name"] as! String
     if op["load"] as? Bool == true {
       v.load(URLRequest(url:url))
       try await Task.sleep(nanoseconds:200_000_000)
       while v.isLoading { try await Task.sleep(nanoseconds:100_000_000) }
     }
     let code=op["code"] as! String
     let output=try await v.callAsyncJavaScript("await window.ready; "+code,arguments:["pw":pass],in:nil,contentWorld:.page)
     try await Task.sleep(nanoseconds:200_000_000)
     let pic=try await v.takeSnapshot(configuration:cfg)
     let bitmap=NSBitmapImageRep(data:pic.tiffRepresentation!)!
     try bitmap.representation(using:.png,properties:[:])!.write(to:URL(fileURLWithPath:args[3]).appendingPathComponent(title+".png"))
     print(title,output ?? "OK")
     fflush(stdout)
    }
    withExtendedLifetime(windows){}
    exit(0)
  } catch {
    print((error as NSError).userInfo)
    exit(1)
  }
 }
}
