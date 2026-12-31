await window.ready
if ($('#rail').querySelectorAll('[data-cmd^="go:"]').length !== 8) throw Error('导航项目不全')
if (ui.route !== 'image') await command('go:image')
await $('.pictureFull').decode()
return { image: $('.pictureFull').naturalWidth, overflow: document.body.scrollWidth - innerWidth }
