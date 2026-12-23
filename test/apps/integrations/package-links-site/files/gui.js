// The button opens a window; on load the page asks for one with no press, which must open nothing.
document.getElementById('button').addEventListener('click', () => { window.open('https://__AUTH__/index.html?by=button') })
window.open('https://__AUTH__/index.html?by=load')
