import test from "node:test";
import assert from "node:assert/strict";
import { searchBlenderOpenMovies, isSafeBlenderMediaUrl } from "../src/blender-open-movies.mjs";
import { canPlay } from "../src/stream-logic.mjs";

const films = [
  { id: "bf1f3fb5-b119-4f9f-9930-8e20e892b898", name: "Big Buck Bunny", duration: 596, height: 720 },
  { id: "0eb052d0-fd51-43e6-aa33-ecdbf77a5d40", name: "Sintel - Third Open Movie by Blender Foundation", duration: 888, height: 720 },
  { id: "8533ea43-4271-4a57-9694-e9d0b35e1aa1", name: "Tears of Steel - Blender VFX Open Movie", duration: 734, height: 720 }
];
function response(data, status=200) { return { ok: status >= 200 && status < 300, status, json: async () => data }; }

test("Blender adapter scopes discovery to three exact official films and keeps API Unknown separate from license evidence", async () => {
  const calls=[];
  const fetchMock=async input => {
    const url=String(input); calls.push(url);
    if (url.includes("/search/videos")) {
      const uuid=new URL(url).searchParams.get("search")==="Big Buck Bunny" ? films[0].id : new URL(url).searchParams.get("search")==="Sintel" ? films[1].id : films[2].id;
      const film=films.find(x=>x.id===uuid);
      return response({ data: [{ uuid: film.id, name: film.name, duration: film.duration, channel:{name:"blender_open_movies"}, account:{name:"blender"}, licence:{label:"Unknown"} }] });
    }
    const uuid=url.split("/").at(-1); const film=films.find(x=>x.id===uuid);
    return response({ uuid, name:film.name,duration:film.duration,channel:{name:"blender_open_movies"},account:{name:"blender",displayName:"Blender Foundation"},licence:{label:"Unknown"},files:[{fileUrl:`https://video.blender.org/object-storage/web_videos/${uuid}-${film.height}.mp4`}],publishedAt:"2026-01-01T00:00:00Z" });
  };
  const records=await searchBlenderOpenMovies("anything",fetchMock);
  assert.equal(records.length,3);
  assert.equal(calls.length,6);
  assert.deepEqual(records.map(x=>x.durationSeconds),[596,888,734]);
  assert.equal(records[0].sourceLicenseLabel,"Unknown");
  assert.match(records[0].licenseName,/CC BY 3.0/);
  assert.match(records[0].rightsEvidenceUrl,/peach\.blender\.org/);
  assert.match(records[0].directMediaUrl,/video\.blender\.org\/object-storage/);
  assert.notEqual(records[0].pageUrl,records[0].directMediaUrl);
  assert.equal(records[0].rightsSignalEligible,true);
  assert.equal(records[0].musicRightsReviewed,false);
});

test("Blender media URLs are restricted to official host, exact film UUID and MP4 object paths", () => {
  const uuid=films[0].id;
  assert.equal(isSafeBlenderMediaUrl(`https://video.blender.org/object-storage/web_videos/${uuid}-720.mp4`,uuid),true);
  assert.equal(isSafeBlenderMediaUrl(`https://evil.example/object-storage/web_videos/${uuid}-720.mp4`,uuid),false);
  assert.equal(isSafeBlenderMediaUrl(`https://video.blender.org/object-storage/web_videos/${films[1].id}-720.mp4`,uuid),false);
  assert.equal(isSafeBlenderMediaUrl(`https://video.blender.org/object-storage/web_videos/${uuid}-720.zip`,uuid),false);
});

test("Blender license evidence never bypasses full content, credit, music or platform review", () => {
  const item={provider:"blender-open-movies",peerTubeUuid:films[0].id,peerTubeInstance:"https://video.blender.org",directMediaUrl:`https://video.blender.org/object-storage/web_videos/${films[0].id}-720.mp4`,durationSeconds:596,shortDurationException:true,shortDurationExceptionReviewedAt:"2026-12-04T00:00:00.000Z",status:"candidate",redistribution:false,source:"Blender Open Movies",contentReview:null,rightsReview:null};
  assert.equal(canPlay(item),false);
  assert.equal(canPlay({...item,status:"approved",redistribution:true,contentReview:{outcome:"safe",reviewedAt:"2026-12-04",fullVideoAndAudioReviewed:true},rightsReview:{twitch:true,kick:true,creatorAndEmbeddedRightsChecked:true,reviewedAt:"2026-12-04"}}),true);
});
