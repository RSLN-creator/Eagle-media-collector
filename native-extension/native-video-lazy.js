      if(!quote&&hasVideoHint&&!targets.some(t=>t.type==="video")&&!pending){
        const found=new Map();
        for(const node of videoHints){
          const candidate=nativeExactVideo(node,knownVideos,exactSingleVideo);
          if(candidate)found.set(candidate.url,candidate);
        }
        if(found.size){
          for(const candidate of found.values())targets.push({...candidate,type:"video"});
          pending=Math.max(0,knownVideos.length-found.size);
        }else pending=Math.max(1,knownVideos.length);
      }