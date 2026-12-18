import {test} from "node:test";
import assert from "node:assert/strict";
import {taskGroups} from "../ui/crew.js";

test("project filters keep the active chat separate and show unresolved changes across chats", () => {
  const jobs = [
    {id:"a", parent:"one", status:"running"},
    {id:"b", parent:"two", status:"done", write:true, files:["index.js"],test:{status:"fail"}},
    {id:"c", parent:"one", status:"merged", write:true, files:["foo"],test:{status:"fail"}},
    {id:"d", parent:"two", status:"done", write:true, files:[]},
    {id:"e", status:"failed"},
    {id:"f", status:"done", test:{status:"running"}},
  ];
  const groups = taskGroups(jobs,"one");
  const ids = rows=>rows.map(j=>j.id);
  assert.deepEqual(ids(groups.chat),["c","a"]);
  assert.deepEqual(ids(groups.review),["b"]);
  assert.deepEqual(ids(groups.failed),["e","b"]);
  assert.deepEqual(ids(groups.running),["f","a"]);
  assert.deepEqual(ids(groups.all),["f","e","d","c","b","a"]);
  assert.equal(jobs[0].id,"a");
  assert.deepEqual(taskGroups(jobs,null).chat,[]);
});
