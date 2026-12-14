import { ImageResponse } from "next/og";

export function shareImage(label: string, title: string) {
  const size = title.length > 115 ? 49 : title.length > 82 ? 56 : title.length > 46 ? 68 : 80;
  return new ImageResponse(
    <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column",
      background: "#0c1518", color: "#f4f6ef", padding: "55px 70px 50px" }}>
      <div style={{display:"flex", alignItems:"center", borderBottom:"2px solid #34474a", paddingBottom:30}}>
        <div style={{ display:"flex", alignItems:"center",marginRight:22 }}>
          {[31, 54, 63, 39].map(height => <div key={height} style={{height, background:"#81dfbf", width:6, marginRight:8}} />)}
        </div>
        <span style={{ fontSize:36, letterSpacing:"-1px", fontWeight:700 }}>The Daily Consensus</span>
      </div>
      <div style={{ display:"flex", flexDirection:"column", flex:1, justifyContent:"center" }}>
        <div style={{color:"#81dfbf", fontSize:24, textTransform:"uppercase", letterSpacing:"3px", marginBottom:20}}>{label}</div>
        <div style={{ display:"flex", fontSize:size, fontWeight:700, letterSpacing:"-2px", lineHeight:1.11 }}>{title}</div>
      </div>
      <div style={{ display:"flex", fontSize:25, color:"#c7d3d1" }}>thedailyconsensus.com</div>
    </div>,
    { width: 1200, height: 630 },
  );
}
