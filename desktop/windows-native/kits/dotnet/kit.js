// dotnet kit (being written).
(function (lib, ctx) {
  'use strict';
  function detect(modules) { return lib.detect('dotnet', modules); }
  return { name: 'dotnet', detect };
})
