let chatHistory = [];

export function initChatbox() {
  const chatbox = document.getElementById('ai-chatbox');
  const chatToggle = document.getElementById('chat-toggle');
  const chatInput = document.getElementById('chat-input');
  const chatSendBtn = document.getElementById('chat-send');
  const chatMessages = document.getElementById('chat-messages');

  if (!chatbox || !chatInput || !chatSendBtn || !chatMessages) return;

  chatToggle.addEventListener('click', () => {
    chatbox.classList.toggle('minimized');
    chatToggle.textContent = chatbox.classList.contains('minimized') ? '+' : '-';
  });

  async function sendMessage() {
    const text = chatInput.value.trim();
    if (!text) return;

    // Add user message to UI
    appendMessage(text, 'user-message');
    chatInput.value = '';
    
    // Disable input while waiting
    chatInput.disabled = true;
    chatSendBtn.disabled = true;
    
    // Add temporary loading message
    const loadingId = 'loading-' + Date.now();
    appendMessage('Thinking...', 'ai-message', loadingId);

    try {
      // Send to backend
      const response = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: text, history: chatHistory })
      });

      if (!response.ok) {
        throw new Error(`Server error: ${response.status}`);
      }

      const data = await response.json();
      
      // Remove loading message
      document.getElementById(loadingId)?.remove();

      // Add AI response to UI
      appendMessage(data.text || "Sorry, I couldn't process that.", 'ai-message');
      
      // Update history
      chatHistory.push({ role: 'user', parts: [{ text }] });
      chatHistory.push({ role: 'model', parts: [{ text: data.text }] });

    } catch (err) {
      console.error(err);
      document.getElementById(loadingId)?.remove();
      appendMessage(`Error: ${err.message}`, 'ai-message');
    } finally {
      chatInput.disabled = false;
      chatSendBtn.disabled = false;
      chatInput.focus();
    }
  }

  function appendMessage(text, className, id = null) {
    const div = document.createElement('div');
    div.className = `message ${className}`;
    if (id) div.id = id;
    
    // Very simple markdown-to-html for bolding and links if needed
    // For now, just plain text with line breaks
    div.innerHTML = text.replace(/\\n/g, '<br>');
    
    chatMessages.appendChild(div);
    chatMessages.scrollTop = chatMessages.scrollHeight;
  }

  chatSendBtn.addEventListener('click', sendMessage);
  chatInput.addEventListener('keypress', (e) => {
    if (e.key === 'Enter') sendMessage();
  });
}
