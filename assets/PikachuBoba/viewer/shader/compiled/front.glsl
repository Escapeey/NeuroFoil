precision highp float;
varying vec2 vUv;
uniform float uTime,uFoil,uScale,uDepth,uBgDepth,uSafeScale,uBackPrint;
uniform vec2 uSafeOffset;
uniform vec3 uView;
float hash(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
float noise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x),f.y);}
float inside(vec2 p){return step(0.,p.x)*step(0.,p.y)*step(p.x,1.)*step(p.y,1.);}
vec2 parallax(vec2 p,float s,float d){return (p-.5)*s+.5+uView.xy/max(abs(uView.z),.35)*d*.14;}
vec3 ramp(float t){t=fract(t);if(t<0.5919)return mix(vec3(0.502,0.502,0.502),vec3(0.502,0.502,0.502),(t-0.0)/0.5919);if(t<0.6156)return mix(vec3(0.502,0.502,0.502),vec3(0.0,0.8157,1.0),(t-0.5919)/0.0237);if(t<0.662)return mix(vec3(0.0,0.8157,1.0),vec3(0.0,0.1882,1.0),(t-0.6156)/0.0464);if(t<0.7082)return mix(vec3(0.0,0.1882,1.0),vec3(0.5412,0.0,0.902),(t-0.662)/0.0462);if(t<0.7556)return mix(vec3(0.5412,0.0,0.902),vec3(1.0,0.0,0.2824),(t-0.7082)/0.0474);if(t<0.802)return mix(vec3(1.0,0.0,0.2824),vec3(1.0,0.6588,0.0),(t-0.7556)/0.0464);if(t<0.8482)return mix(vec3(1.0,0.6588,0.0),vec3(0.1333,0.902,0.2353),(t-0.802)/0.0462);if(t<0.8719)return mix(vec3(0.1333,0.902,0.2353),vec3(0.502,0.502,0.502),(t-0.8482)/0.0237);return mix(vec3(0.502,0.502,0.502),vec3(0.502,0.502,0.502),(t-0.8719)/0.1281);}
float field(vec2 p){vec2 a=p+uView.xy*0.89;vec2 q=a*0.3;vec2 id=floor(q),fr=fract(q);float d=9.;for(int y=-1;y<=1;y++){for(int x=-1;x<=1;x++){vec2 g=vec2(float(x),float(y));vec2 o=mix(vec2(.5),vec2(hash(id+g),hash(id+g+43.3)),0.24);float nd=length(g+o-fr);d=min(d,nd);}}return smoothstep(0.,0.55,clamp(d/0.7071,0.,1.));}
vec3 foilAt(vec2 uv){return ramp(field(uv)*1.0+noise(uv*140.0)*0.07+-0.035);}
vec3 blendOp(vec3 b,vec3 f){return mix(2.*b*f,1.-2.*(1.-b)*(1.-f),step(vec3(.5),b));}
float star1(vec2 p){vec2 q=p*120.0,id=floor(q),f=fract(q);float first=9.,second=9.;for(int y=-1;y<=1;y++){for(int x=-1;x<=1;x++){vec2 g=vec2(float(x),float(y));vec2 o=vec2(hash(id+g),hash(id+g+43.3));float d=length(g+o-f);if(d<first){second=first;first=d;}else second=min(second,d);}}float edge=1.-smoothstep(.01,.035,second-first);float sparse=step(0.9,hash(id+8.8));float twinkle=pow(.5+.5*sin(uTime*1.8+hash(id)*30.+uView.x*27.+uView.y*21.),6.);return edge*sparse*twinkle;}
float grid(vec2 p,float scale){vec2 g=abs(fract(p*scale)-.5);return max(smoothstep(.42,.5,g.x),smoothstep(.42,.5,g.y));}
uniform sampler2D tSubject,tBackground,tText,tLine,tFrame;
void main(){
vec2 uv=vUv;
vec2 su=parallax(uv,uScale,uDepth)*uSafeScale+uSafeOffset;
vec2 bu=parallax(uv,1.,uBgDepth);
vec4 sub=texture2D(tSubject,clamp(su,0.,1.));sub.a*=inside(su);
vec3 bg=texture2D(tBackground,clamp(bu,0.,1.)).rgb;
vec3 foil=foilAt(uv);
float sweep0=pow(max(0.,sin((dot(uv,vec2(0.83,0.35))+dot(uView.xy,vec2(1.8,0.9)))*6.2831853)),16.0);
bg=mix(bg,blendOp(bg,foil),uFoil*1.0);
vec3 subject=mix(sub.rgb,blendOp(sub.rgb,foil),uFoil*1.0);
vec3 col=mix(bg,subject,sub.a);
vec4 fr=texture2D(tFrame,uv);
vec3 fc=mix(fr.rgb,blendOp(fr.rgb,foil),uFoil*1.0);
col=mix(col,fc,fr.a);
col+=foil*sweep0*uFoil*0.22;
col+=vec3(0.749,0.902,1.0)*star1(bu)*uFoil*0.35*(1.-sub.a*0.6);
vec4 text=texture2D(tText,uv);
vec3 tc=mix(text.rgb,foil,clamp(0.5*uFoil,0.,1.));
col=mix(col,tc,text.a);
gl_FragColor=vec4(pow(max(col,vec3(0.)),vec3(2.2)),1.);
#include <tonemapping_fragment>
#include <colorspace_fragment>
}