/**
 * Defines `createSlideUpdater(container)` inside a slide document. Unchanged slides keep their
 * elements across updates, so an edit elsewhere in the deck doesn't reload images or restart media.
 */
export const SLIDE_FRAME_CONTENT_SCRIPT = `
  function createSlideUpdater(container) {
    // Slides are matched by rendered markup because the live elements carry display state.
    var sources = [];

    function hasFailedImage(slide) {
      return Array.from(slide.querySelectorAll('img')).some(function (image) {
        return image.complete && image.naturalWidth === 0;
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
        // Rebuilding the slide requests its failed images again.
        var source = hasFailedImage(slide) ? null : sources[index];
        var matches = reusable.get(source);
        if (matches) matches.push(slide);
        else reusable.set(source, [slide]);
      });
      var slides = nextSlides.map(function (slide, index) {
        var matches = reusable.get(nextSources[index]);
        return (matches && matches.shift()) || slide;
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
