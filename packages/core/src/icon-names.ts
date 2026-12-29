// Names for buttons that only show a picture, so "click delete" works on them.

/** What people call the pictures of icon sets that leave the picture's name in the page. */
const NAMES: Record<string, string> = {
  more: "More options", "more vert": "More options", "more horiz": "More options", "more vertical": "More options", "more horizontal": "More options", ellipsis: "More options", "ellipsis vertical": "More options",
  x: "Close", xmark: "Close", clear: "Close", trash: "Delete", "trash 2": "Delete", pencil: "Edit", create: "Edit", "mode edit": "Edit", "arrow back": "Back", "arrow left": "Back",
  "chevron left": "Previous", "chevron right": "Next", plus: "Add", "file download": "Download", "file upload": "Upload", "content copy": "Copy", cog: "Settings", gear: "Settings",
  visibility: "Show", "visibility off": "Hide", eye: "Show", "eye off": "Hide",
};

/** Material icons lose their names when a site is built, so know the common ones by a fingerprint of their shape. */
const SHAPES: Record<string, string> = {
  Close: "1j7j8qz 2h0xt3",
  Delete: "1v6epjl iy4s1q 1glvmd 1ox3zth 10vgyxk 1qqzoa9 1r1lapa slp63e",
  Edit: "qvauw8 lhfkl4 5zlpih 1shypql 82x2mn 16j6n74 1gsycd7",
  "More options": "3rjgbu 18a65jr",
  Add: "5qjkhp airnku",
  Remove: "s0cmts 1ife3cg",
  Back: "1566xex deizle 1hj7owm b3lp64 lzpe7o 1e9pmkk 184xvwk",
  Previous: "1pkiepo 135210o 12wq2qp 1fywlro",
  Next: "gn3ozi 1duf4u3 12w8yvp kywyba",
  Expand: "1vrhxkh 140neau elrsz qf52nv",
  Collapse: "bz0611 er67kt qfo0cj 1tb6rws",
  Refresh: "11tb0nb 1hc4ywl",
  Download: "2vhhqt 1vs2e2c 1bk5izd 1le9n2j 1hy8jx2 124mtk4",
  Upload: "vj5zd5 12c1ioy hy4ca8 1dk2i0r 1o5fwnt glrmvm",
  Show: "1u4hyi4 1elt4g6 1iqr3c4",
  Hide: "1tu6o19 4xwcru gv8tkc",
  Save: "15yxdbj 1maoldb 1gg2w5m",
  Menu: "c2giju 39rpey",
  Search: "bchvd1 1jqoktk",
  Copy: "dve9o6 11q5l4n",
  Info: "foj78g 13jel5z r9ehch 5qim9a",
  Settings: "1czg1yh 1fu0i8y 1caukh3",
  Share: "spl7vo vvqgvy",
  Print: "1qm9m07 1nzuixh 15664t 8k4i19 1mo1tgv",
  Filter: "1nx317 11s2tyz kbyq9m 1yi1xie 1gxw5gt",
  Send: "xhhy4n u8455y jj8bae",
  "Open in new tab": "bb1sz7 dbaec8 f6d456",
};
const shapes = new Map(Object.entries(SHAPES).flatMap(([name, marks]) => marks.split(" ").map((mark) => [mark, name] as const)));

function fingerprint(shape: string): string {
  let sum = 0;
  for (let i = 0; i < shape.length; i++) sum = (Math.imul(sum, 31) + shape.charCodeAt(i)) | 0;
  return (sum >>> 0).toString(36);
}

export function iconName(element: Element): string {
  const icon = element.querySelector("svg, i");
  if (!icon) return "";
  const shape = shapes.get(fingerprint(icon.querySelector("path")?.getAttribute("d") ?? ""));
  if (shape) return shape;
  const name = /^(\w+?)(?:Outlined|Outline|Rounded|Sharp|TwoTone)*Icon$/.exec(icon.getAttribute("data-testid") ?? "")?.[1] ??
    /(?:^| )(?:lucide|fa|bi|ti|tabler-icon)-(?!solid|regular|brands|fw)([a-z][a-z0-9-]*)/.exec(icon.getAttribute("class") ?? "")?.[1] ?? "";
  const said = name.replace(/([a-z])([A-Z0-9])/g, "$1 $2").replace(/-/g, " ").toLowerCase();
  return NAMES[said] ?? said.replace(/^./, (first) => first.toUpperCase());
}
