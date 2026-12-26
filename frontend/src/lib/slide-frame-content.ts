/**
 * Defines `createSlideUpdater(container)` inside a slide document. Unchanged slides keep their
 * elements across updates, so an edit elsewhere in the deck doesn't reload images or restart media.
 */
export const SLIDE_FRAME_CONTENT_SCRIPT = `
  function createSlideUpdater(container) {
    // Slides are matched by rendered markup because the live elements carry display state.
    var sources = [];

    function retryFailedImages(slide) {
      slide.querySelectorAll('img[src]').forEach(function (image) {
        // Setting the same source again repeats the request.
        if (image.complete && image.naturalWidth === 0) image.src = image.getAttribute('src');
      });
    }

    return function (html) {
      var template = document.createElement('template');
      template.innerHTML = html;
      var nextDeck = template.content.querySelector('div.marpit');
      var deck = container.querySelector('div.marpit');
      var nextSlides = nextDeck ? Array.from(nextDeck.children) : [];
      var nextSources = nextSlides.map(function (slide) { return slide.outerHTML; });

      if (!deck || !nextDeck) {
        container.innerHTML = html;
        sources = nextSources;
        return;
      }

      var reusable = new Map();
      Array.from(deck.children).forEach(function (slide, index) {
        var matches = reusable.get(sources[index]);
        if (matches) matches.push(slide);
        else reusable.set(sources[index], [slide]);
      });
      var slides = nextSlides.map(function (slide, index) {
        var matches = reusable.get(nextSources[index]);
        var kept = matches && matches.shift();
        if (kept) retryFailedImages(kept);
        return kept || slide;
      });
      // Remove replaced slides first: moving a kept slide past them would restart its media.
      reusable.forEach(function (unused) {
        unused.forEach(function (slide) { slide.remove(); });
      });
      slides.forEach(function (slide, index) {
        if (deck.children[index] !== slide) {
          deck.insertBefore(slide, deck.children[index] || null);
        }
      });
      sources = nextSources;
    };
  }
`;
