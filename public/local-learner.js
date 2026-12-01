function readInvitation() {
 const invitation = new URLSearchParams(location.hash.slice(1)).get('invite')
 if (location.hash) history.replaceState(null, '', location.pathname)
 const valid = /^[a-f0-9]{64}$/.test(invitation ?? '')
 document.querySelector('#local-learner-invite').value = valid ? invitation : ''
 document.querySelector('#local-learner-accept').disabled = !valid
 document.querySelector('#local-learner-hint').hidden = valid
}
addEventListener('hashchange', readInvitation)
readInvitation()
