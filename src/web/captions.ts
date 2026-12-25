import { defaultStyle, type CaptionStyle, type Cue } from '../model'

export function canvas(width:number,height:number){
  const surface=document.createElement('canvas')
  surface.width=width
  surface.height=height
  const ctx=surface.getContext('2d')
  if(!ctx)throw new Error('当前浏览器无法绘制字幕。')
  return ctx
}

export function paint(ctx:CanvasRenderingContext2D,c:Cue,bi:boolean,style=defaultStyle){
  const {width:w,height:h}=ctx.canvas
  const size=Math.min(w*.044,h*.064)*style.size/100
  const lines:{text:string;font:string;step:number;color:string}[]=[]
  let max=0
  function wrap(text:string,ja:boolean){
    const font=ja?'600 '+size+'px Meiryo, sans-serif':'500 '+size*.73+'px "Microsoft YaHei", sans-serif'
    const step=size*(ja?1.32:1.02)
    const color=style.color
    ctx.font=font
    function append(line:string){
      max=Math.max(max,ctx.measureText(line).width)
      lines.push({text:line,font,step,color})
    }
    for(const part of text.split('\n')){
      let line=''
      for(const ch of part.trim()){
        if(line && ctx.measureText(line+ch).width>w*.87){append(line);line=''}
        line+=ch
      }
      if(line)append(line)
    }
  }
  wrap(c.ja,true)
  if(bi)wrap(c.zh,false)
  const height=lines.reduce((n,l)=>n+l.step,0)
  if(height>h*.55)throw new Error('字幕占用画面过多，请调小字号或拆分字幕。')
  const pad=size*.38
  const margin=h*(h>w?.11:.06)+pad
  let y=style.position==='top'?margin:style.position==='middle'?(h-height)/2:h-margin-height
  if(style.background){
    ctx.beginPath()
    ctx.roundRect((w-max)/2-pad,y-pad,max+2*pad,height+2*pad,size*.25)
    ctx.fillStyle='rgba(5,15,19,.75)'
    ctx.fill()
  }
  ctx.lineJoin='round'
  ctx.strokeStyle='#081215'
  if(style.outline)ctx.lineWidth=style.outline*size*.08
  ctx.textAlign='center'
  ctx.textBaseline='middle'
  for(const line of lines){
    ctx.fillStyle=line.color
    ctx.font=line.font
    if(style.outline)ctx.strokeText(line.text,w/2,y+line.step/2)
    ctx.fillText(line.text,w/2,y+line.step/2)
    y+=line.step
  }
}
export function preview(c:Cue & {captionStyle?:CaptionStyle},bi:boolean,width:number,height:number){
  const ctx=canvas(width,height)
  paint(ctx,c,bi,c.captionStyle)
  return new Promise<Response>((resolve,reject)=>ctx.canvas.toBlob(blob=>
    blob?resolve(new Response(blob)):reject(new Error('无法绘制预览。'))))
}
