const select = (s) => document.querySelector(s)
const materials = select('#materials'),
  engines = select('#engines')
const takes = [...document.querySelectorAll('audio')]
for (const player of takes)
  player.addEventListener('play', () => {
    for (const other of takes) if (other !== player) other.pause()
  })
function sample(player, selector) {
  const buttons = [...document.querySelectorAll(selector)]
  let cue
  function clear() {
    cue = undefined
    for (const b of buttons) b.classList.remove('on')
  }
  function play(b) {
    clear()
    cue = b
    b.classList.add('on')
    player.currentTime = +b.dataset.start
    select('output').textContent = ''
    player.play().catch((e) => {
      if (e.name !== 'AbortError')
        select('output').textContent = 'Use the player controls or download the WAV to listen.'
    })
  }
  buttons.forEach((b) => (b.onclick = () => play(b)))
  player.addEventListener('pause', () => {
    if (player.paused) clear()
  })
  function stopAtEnd() {
    if (!cue || player.paused) return
    const stop = buttons[buttons.indexOf(cue) + 1]
    if (stop && player.currentTime >= Number(stop.dataset.start) - 0.018) player.pause()
  }
  player.addEventListener('timeupdate', stopAtEnd)
  player.addEventListener('play', () => {
    function frame() {
      stopAtEnd()
      if (!player.paused) requestAnimationFrame(frame)
    }
    requestAnimationFrame(frame)
  })
  return { play, current: () => cue, clear }
}
const finishes = sample(materials, '.materials button')
select('.all').onclick = () => {
  finishes.clear()
  materials.currentTime = 0
  materials.play().catch(() => {
    select('output').textContent = 'Press play to hear all five materials.'
  })
}
const reel = sample(engines, '.cues button')
const choices = [...document.querySelectorAll('.engines button')]
for (const button of choices)
  button.onclick = () => {
    const selected = reel.current()
    const resume = !engines.paused
    const seek = engines.currentTime
    for (const b of choices) b.setAttribute('aria-pressed', String(b === button))
    select('#take').textContent = button.textContent + ' WAV ↓'
    select('#take').href = engines.src = button.dataset.track + '.wav'
    if (selected) reel.play(selected)
    else if (resume) {
      engines.currentTime = seek
      engines.play().catch(() => {
        select('output').textContent = 'Press play to hear this engine.'
      })
    }
  }
