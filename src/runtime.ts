export const pages=import.meta.env.MODE==='pages'
export const asset=(file:string)=>import.meta.env.BASE_URL+file
export const demoVideo=asset('demo.mp4')
