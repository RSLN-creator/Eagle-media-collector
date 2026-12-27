  function queueArticleNode(node) {
    if (!node || node.nodeType !== 1) return false;
    let queued = false;
    try {
      if (node.closest('.eagle-bar-wrap,.eagle-panel-mask,.eagle-save-preview,.eagle-media-action')) return false;
      const selector='article,[role="article"]';
      const ancestor=node.closest(selector);
      // All descendants of a post resolve upward to the same outer semantic
      // post. Avoid rescanning its entire contents on every media/text update.
      // Nodes outside a post (including newly mounted top-level batches) still
      // require the original subtree discovery.
      const candidates=ancestor?[ancestor]:node.querySelectorAll(selector);
      for(const el of candidates){
        let root=postRoot(el);
        while(root&&isNestedPostRoot(root))root=postRoot(root.parentElement);
        if(!root)continue;
        const art=root.tagName==="ARTICLE"?root:(root.querySelector("article")||root);
        if(art&&!pendingArticles.has(art)&&pendingArticles.size<MAX_PENDING_ARTICLES){
          pendingArticles.add(art);queued=true;
        }
      }
    }catch(e){}
    return queued;
  }
