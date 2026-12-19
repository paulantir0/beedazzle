export const styles = '<style>body{margin:0;font:16px system-ui}a{color:inherit}button{font:inherit}</style>';
export const fixtures = {
  'x.com': (path) =>
    path.includes('/about')
      ? '<main><span>@plantclub</span><div role="tab"><span>Account based in</span><span>United States</span></div></main>'
      : '<main style="width:580px;margin:64px auto"><article data-testid="tweet"><div data-testid="User-Name"><a href="/plantclub">Orchard</a></div><p>Today in the studio</p><button data-testid="like"><svg width="25" height="25"></svg> Like</button></article></main><aside data-testid="UserCell"><a href="/plantclub">Orchard</a><button data-testid="123-follow">Follow</button></aside>',
  'discord.com': () =>
    '<div id="app-mount"><div class="base_fixture"><div class="sidebar_fixture">Friends</div></div><div class="bg_test theme-test">Chat</div></div>',
  'calendar.google.com': () =>
    '<div role="main"><div role="grid" style="height:700px;display:flex;overflow:auto"><div role="gridcell" data-column-index="1" style="height:1441px;width:400px"><div data-eventid="demo" data-eventchip="true" role="button" style="position:absolute;top:160px;height:58px;width:380px;background:#2869df">Study</div></div><div role="gridcell" data-column-index="2" style="height:1441px;width:400px"></div></div></div>',
  'linear.app': () =>
    '<main>' +
    Array.from(
      { length: 8 },
      (_, i) =>
        '<div><a href="/demo/issue/BEE-' +
        (i + 1) +
        '/task">BEE-' +
        (i + 1) +
        ' <span title="Task ' +
        i +
        '">Task ' +
        i +
        '</span></a></div>',
    ).join('') +
    '</main>',
  'open.spotify.com': () =>
    '<main><div data-testid="action-bar-row"><button>Actions</button></div>' +
    Array.from(
      { length: 18 },
      (_, i) =>
        '<div data-testid="tracklist-row"><div aria-colindex="1"><button aria-label="Play track ' +
        i +
        '" onclick="document.title=String(' +
        i +
        ')">Play</button></div><a href="/track/abcdefghijklmnopqrstu' +
        i +
        '">Track ' +
        i +
        '</a> <a href="/artist/artist">Album ' +
        i +
        '</a></div>',
    ).join('') +
    '</main>',
};
