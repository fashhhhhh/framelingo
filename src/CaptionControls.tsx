import {RotateCcw} from 'lucide-react'
import {defaultStyle,type CaptionStyle} from './model'

const palette=[['白色','#ffffff'],['暖黄','#ffdc66'],['薄荷绿','#95f5cc'],['天蓝','#91dcff'],['浅粉','#ffaabf']]

export function CaptionControls({value,change,busy}:{
  value:CaptionStyle;change:(style:CaptionStyle)=>void;busy:boolean
}){
  function patch(changes:Partial<CaptionStyle>){change({...value,...changes})}
  return <fieldset className="caption-style" disabled={busy} aria-label="字幕样式">
    <div className="style-title"><b>字幕样式</b>
      <button onClick={()=>change(defaultStyle)}><RotateCcw/>恢复默认</button>
    </div>
    <label>字号<input type="range" aria-label="字幕字号" min={70} max={140} step={5}
      value={value.size} onChange={e=>patch({size:+e.target.value})}/><output>{value.size}%</output></label>
    <div className="style-row" role="group" aria-label="字幕颜色">
      <span>颜色</span>
      {palette.map(([name,color])=><button key={name} className="swatch" aria-label={name} title={name}
        aria-pressed={color===value.color} style={{backgroundColor:color}} onClick={()=>patch({color})}/>)}
      <label className="custom-color" title="自定义颜色">自选
        <input type="color" aria-label="自定义颜色" value={value.color} onChange={e=>patch({color:e.target.value})}/>
      </label>
    </div>
    <div className="style-row"><span>位置</span>
      <div className="seg position-options" role="group" aria-label="字幕位置">
        {(['top','middle','bottom'] as const).map((position,i)=>
          <button key={position} aria-pressed={value.position===position}
            onClick={()=>patch({position})}>{['顶部','居中','底部'][i]}</button>)}
      </div>
    </div>
    <label>描边<input type="range" aria-label="字幕描边" min={0} max={3}
      value={value.outline} onChange={e=>patch({outline:+e.target.value})}/>
      <output>{['无','细','中','粗'][value.outline]}</output>
    </label>
    <label className="box-toggle">半透明底色<input type="checkbox" role="switch" checked={value.background}
      onChange={e=>patch({background:e.target.checked})}/></label>
  </fieldset>
}
