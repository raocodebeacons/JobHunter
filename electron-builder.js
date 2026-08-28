module.exports = {
  appId: 'com.codebeacons.jobhunter',
  productName: 'Job Hunter',
  directories: {
    output: 'release',
  },
  files: [
    'dist/**/*',
    'dist-electron/**/*',
  ],
  mac: {
    target: [{ target: 'dmg', arch: ['arm64', 'x64'] }],
    icon: 'public/icon.icns',
    extraResources: [
      {
        from: 'resources/chromium',
        to: 'chromium',
        filter: ['**/*'],
      },
    ],
  },
  dmg: {
    title: 'Job Hunter',
  },
  win: {
    target: [{ target: 'zip', arch: ['x64'] }],
    extraResources: [
      {
        from: 'resources/chromium-win',
        to: 'chromium',
        filter: ['**/*'],
      },
    ],
  },
  extraResources: [
    {
      from: 'resources/.env',
      to: '.env',
    },
  ],
}
