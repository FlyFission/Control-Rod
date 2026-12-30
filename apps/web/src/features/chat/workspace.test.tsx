import { act, renderHook } from "@testing-library/react";
import { expect, it } from "vitest";
import { saveMode } from "../../lib/mode.js";
import { WorkspaceProjectUser, selectProject } from "../../lib/projects.js";
import { useResumeKey } from "./Workspace.js";

it("changing scope does not migrate an open thread into another workspace", () => {
  localStorage.clear();
  const user = "reader";
  const project = { id: "p1", name: "North", mode: "software" };
  localStorage.setItem("cr.projects.v1:reader", JSON.stringify([project]));
  selectProject(user, project.id);
  const { result, rerender } = renderHook((thread: string) => useResumeKey(thread), {
    initialProps: "first", wrapper: ({ children }) => <WorkspaceProjectUser value={user}>{children}</WorkspaceProjectUser>,
  });
  const initial = result.current;
  expect(initial).toBeTruthy();
  act(() => selectProject(user, null));
  expect(result.current).toBeUndefined();
  act(() => selectProject(user, project.id));
  expect(result.current).toBe(initial);
  act(() => saveMode("capital-projects"));
  expect(result.current).toBeUndefined();
  rerender("second");
  expect(result.current).toBeTruthy();
  expect(result.current).not.toBe(initial);
  localStorage.clear();
});
