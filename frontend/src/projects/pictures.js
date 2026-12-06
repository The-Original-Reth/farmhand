// Which project documents are pictures the browser can show by itself, by file ending (the backend's
// routers/common.py PICTURE_TYPES has the same list), and what a picture document's version shows.
const PICTURE_ENDINGS = [".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp", ".avif", ".svg"];

export const isPicture = (filename) => {
  const name = (filename || "").toLowerCase();
  return PICTURE_ENDINGS.some((end) => name.endsWith(end));
};

// Its small picture for the list: the 256 px preview Farmhand saved beside it (made once, at upload or Scan projects,
// so a page of big photos only fetches small copies). An SVG has none (it can't be drawn into one here), but it's
// usually small, and is shown as itself in an <img>, where nothing in it can run.
export const pictureThumb = (ver) => ver.preview || (ver.filename.toLowerCase().endsWith(".svg") ? ver.picture : null);

// A project's picture documents, as the viewer shows them: each one's newest version, in the list's order
export const projectPictures = (project) =>
  project.docFiles
    .map((f) => ({ id: f.id, ver: f.versions[0] }))
    .filter(({ ver }) => ver?.picture)
    .map(({ id, ver }) => ({ id, name: ver.filename, src: ver.picture, thumb: pictureThumb(ver), download: ver.download }));
