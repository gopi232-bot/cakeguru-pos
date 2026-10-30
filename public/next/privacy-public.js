const root=document.querySelector('#notices'),button=document.querySelector('#withdraw');
if(root){
  try{
    const response=await fetch('/privacy/notices'),notices=await response.json();
    root.replaceChildren();
    if(!notices.length)root.textContent='No privacy notice has been published. Ask the bakery for its privacy contact. Optional messaging is unavailable until a notice is published.';
    for(const notice of notices){const section=document.createElement('section');section.className='card';for(const [tag,value] of [['h1',notice.title],['small',`${notice.version} · ${notice.language}`],['p',notice.body],['p',`Privacy contact: ${notice.contact}`]]){const element=document.createElement(tag);element.textContent=value;section.append(element);}root.append(section);}
  }catch{root.textContent='Notices could not load. Contact the bakery directly.';}
}
if(button)button.onclick=async()=>{
  button.disabled=true;
  try{const response=await fetch('/privacy/withdraw',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({token:location.hash.slice(1)})}),result=await response.json();document.querySelector('#result').textContent=result.message||result.error;if(!response.ok)button.disabled=false;}
  catch{document.querySelector('#result').textContent='Request could not be confirmed. Retry or contact the bakery.';button.disabled=false;}
};
