"""Optional Blender Python module check. See docs/living-assets.md."""

import argparse
import hashlib
import json
import math
import os
from pathlib import Path
import sys

CLI = argparse.ArgumentParser(description=__doc__)
CLI.add_argument("step", choices=("make", "check", "operator", "animal"))
CLI.add_argument("folder", type=Path)
CLI.add_argument("--operator", type=Path)
CLI.add_argument("--animal", type=Path)
CLI.add_argument("--fps", type=int, default=60, help="Frame rate of the exported production take")
CLI.add_argument("--modules", type=Path, help="Local pip --target directory")
CLI.add_argument("--render", action="store_true", help="Render CPU proofs in the output directory")
args = CLI.parse_args()
out = args.folder.resolve()
out.mkdir(parents=True, exist_ok=True)
os.environ["BLENDER_USER_RESOURCES"] = str(out / "blender-profile")
if args.modules:
    sys.path.insert(0, str(args.modules.resolve()))

import bpy
import numpy as np
from mathutils import Quaternion, Vector

FPS = 24
TIMES = [0, 0.125, 0.25, 0.367, 0.5, 0.75, 1]
OFFSET = np.array([1_000_000.0, 321_000.0, 0.0])


def save(name, value):
    (out / (name + ".json")).write_text(json.dumps(value, indent=2), encoding="utf-8")


def reset(fps):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.unit_settings.system = "METRIC"
    scene.render.fps = fps
    scene.render.fps_base = 1
    scene.frame_start = 0
    scene.frame_end = fps
    return scene


def load(file, fps):
    scene = reset(fps)
    result = bpy.ops.import_scene.gltf(
        filepath=str(file.resolve()), disable_bone_shape=True, guess_original_bind_pose=True
    )
    if result != {"FINISHED"}:
        raise RuntimeError("Blender glTF import failed")
    return scene


def material(name, rgb, roughness=0.56):
    mat = bpy.data.materials.new(name)
    shader = mat.node_tree.nodes.get("Principled BSDF")
    shader.inputs["Base Color"].default_value = (*rgb, 1)
    shader.inputs["Roughness"].default_value = roughness
    return mat


def assemble(name, parts, materials, rig=None):
    """Octagonal sections, one named vertex group per rigid skin region."""
    coords, faces, slots, groups, mouth = [], [], [], {}, []
    for x, y, z, width, depth, height, index, joint in parts:
        start = len(coords)
        for level in (-0.5, 0.5):
            for corner in range(8):
                angle = corner * math.pi / 4
                coords.append(
                    (
                        x + width * 0.5 * math.cos(angle),
                        y + depth * 0.5 * math.sin(angle),
                        z + height * level,
                    )
                )
        ids = list(range(start, start + 16))
        faces.extend([ids[7::-1], ids[8:]])
        for i in range(8):
            j = (i + 1) % 8
            faces.append([ids[i], ids[j], ids[j + 8], ids[i + 8]])
        slots.extend([index] * 10)
        if joint:
            groups.setdefault(joint, []).extend(ids)
        if index == 5:
            mouth.extend(ids[:8])
    mesh = bpy.data.meshes.new(name)
    triangles = []
    materials_by_triangle = []
    for face, slot in zip(faces, slots):
        for i in range(1, len(face) - 1):
            triangles.append((face[0], face[i], face[i + 1]))
            materials_by_triangle.append(slot)
    mesh.from_pydata(coords, [], triangles)
    mesh.update()
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    for mat in materials:
        mesh.materials.append(mat)
    layer = mesh.uv_layers.new(name="UVMap")
    for face, slot in zip(mesh.polygons, materials_by_triangle):
        face.material_index = slot
        for i, index in enumerate(face.loop_indices):
            angle = i * 2 * math.pi / len(face.loop_indices)
            layer.data[index].uv = (0.5 + 0.45 * math.cos(angle), 0.5 + 0.45 * math.sin(angle))
    if rig:
        obj.parent = rig
        obj.modifiers.new(name="Suit", type="ARMATURE").object = rig
        for name, ids in groups.items():
            obj.vertex_groups.new(name=name).add(ids, 1.0, "REPLACE")
        obj.shape_key_add(name="Basis")
        shape = obj.shape_key_add(name="Call")
        for i in mouth:
            shape.data[i].co.z -= 0.028
        return shape
    return None


def build():
    """Metric diagnostic figure with a rising right arm and animated mouth."""
    scene = reset(FPS)
    mats = [
        material("Indigo", (0.025, 0.07, 0.155)),
        material("Flame", (0.9, 0.18, 0.025)),
        material("Clay", (0.52, 0.26, 0.12)),
        material("Graphite", (0.018, 0.019, 0.027)),
        material("Reflector", (0.72, 0.86, 0.81)),
        material("Voice", (0.12, 0.013, 0.008)),
    ]
    rig = bpy.data.objects.new("Movement", bpy.data.armatures.new("Movement"))
    bpy.context.collection.objects.link(rig)
    bpy.context.view_layer.objects.active = rig
    bpy.ops.object.mode_set(mode="EDIT")
    for name, head, tail, parent in [
        ("Hips", (0, 0, 0.8), (0, 0, 1.04), None),
        ("Spine", (0, 0, 1.04), (0, 0, 1.47), "Hips"),
        ("Head", (0, 0, 1.47), (0, 0, 1.72), "Spine"),
        ("Arm.R", (0.21, 0, 1.4), (0.235, 0, 1.115), "Spine"),
        ("Forearm.R", (0.235, 0, 1.115), (0.235, 0, 0.865), "Arm.R"),
    ]:
        bone = rig.data.edit_bones.new(name)
        bone.head, bone.tail = head, tail
        if parent:
            bone.parent = rig.data.edit_bones[parent]
    bpy.ops.object.mode_set(mode="OBJECT")
    parts = [
        (0, 0, 0.935, 0.36, 0.25, 0.17, 0, "Hips"),
        (0, 0, 1.22, 0.398, 0.265, 0.46, 1, "Spine"),
        (0, 0, 1.03, 0.403, 0.28, 0.058, 3, "Spine"),
        (0, 0, 1.29, 0.408, 0.274, 0.044, 4, "Spine"),
        (0, 0, 1.459, 0.14, 0.13, 0.10, 2, "Head"),
        (0, 0, 1.59, 0.195, 0.205, 0.207, 2, "Head"),
        (0, -0.015, 1.696, 0.255, 0.282, 0.045, 1, "Head"),
        (0, 0, 1.736, 0.23, 0.232, 0.088, 1, "Head"),
        (0, -0.101, 1.594, 0.19, 0.038, 0.058, 3, "Head"),
        (0, -0.107, 1.54, 0.065, 0.016, 0.009, 5, "Head"),
    ]
    for sign in (-1, 1):
        x = sign * 0.095
        upper = "Arm.R" if sign == 1 else "Spine"
        lower = "Forearm.R" if sign == 1 else "Spine"
        parts.extend(
            [
                (x, -0.03, 0.065, 0.168, 0.287, 0.13, 3, "Hips"),
                (x, 0, 0.494, 0.153, 0.188, 0.77, 0, "Hips"),
                (x, 0, 0.205, 0.166, 0.197, 0.039, 4, "Hips"),
                (sign * 0.229, 0, 1.271, 0.129, 0.15, 0.307, 1, upper),
                (sign * 0.235, 0, 1.003, 0.115, 0.129, 0.244, 0, lower),
                (sign * 0.235, 0, 1.017, 0.122, 0.136, 0.038, 4, lower),
                (sign * 0.235, 0, 0.847, 0.111, 0.145, 0.143, 3, lower),
            ]
        )
    mouth = assemble("Surveyor", parts, mats, rig)
    assemble(
        "Metre",
        [(-0.68, 0, i * 0.1 + 0.05, 0.072, 0.072, 0.1, i % 2, None) for i in range(10)],
        [mats[3], mats[4]],
    )
    for frame in range(FPS + 1):
        t = frame / FPS
        wave = 0.5 - 0.5 * math.cos(2 * math.pi * t)
        for name, axis, angle in [
            ("Spine", (0, 0, 1), 0.17 * math.sin(2 * math.pi * t)),
            ("Head", (0, 0, 1), -0.25 * wave),
            ("Arm.R", (0, 1, 0), -1.10 * wave),
            ("Forearm.R", (1, 0, 0), -0.95 * wave),
        ]:
            bone = rig.pose.bones[name]
            rest = bone.bone.matrix_local.to_quaternion()
            bone.rotation_mode = "QUATERNION"
            bone.rotation_quaternion = rest.inverted() @ Quaternion(axis, angle) @ rest
            bone.keyframe_insert("rotation_quaternion", frame=frame)
        mouth.value = wave
        mouth.keyframe_insert("value", frame=frame)
    scene.frame_set(0)
    if not (out / "Gauge.blend").exists():
        # A headless source check needs no desktop thumbnail cache.
        bpy.context.preferences.filepaths.file_preview_type = "NONE"
        bpy.ops.wm.save_as_mainfile(filepath=str(out / "Gauge.blend"), copy=True, compress=True)
    status = bpy.ops.export_scene.gltf(
        filepath=str(out / "Gauge.glb"),
        export_format="GLB",
        check_existing=False,
        export_animation_mode="SCENE",
        export_anim_scene_split_object=False,
        export_frame_range=True,
        export_animations=True,
        export_frame_step=1,
        export_morph=True,
        export_morph_animation=True,
        export_skins=True,
        export_armature_object_remove=True,
        export_texcoords=True,
        export_tangents=True,
        export_normals=True,
        export_optimize_animation_size=False,
    )
    if status != {"FINISHED"}:
        raise RuntimeError("Blender glTF export failed")
    save("Gauge-authored", summary(scene, TIMES))
    if args.render:
        render(scene, 0.5, "Gauge-before")


def seek(scene, t):
    frame = t * scene.render.fps / scene.render.fps_base
    scene.frame_set(math.floor(frame), subframe=frame % 1)
    return bpy.context.evaluated_depsgraph_get()


def vertices(obj, depsgraph):
    evaluated = obj.evaluated_get(depsgraph)
    mesh = evaluated.data
    coords = np.empty((len(mesh.vertices), 3), dtype=np.float32)
    mesh.vertices.foreach_get("co", coords.ravel())
    matrix = np.array(evaluated.matrix_world)
    return (coords @ matrix[:3, :3].T + matrix[:3, 3]) * 1000


def inventory(scene):
    meshes = [o for o in scene.objects if o.type == "MESH"]
    return dict(
        blender=bpy.app.version_string,
        meshes=len(meshes),
        skinned=sum(any(m.type == "ARMATURE" for m in o.modifiers) for o in meshes),
        joints=sum(len(a.bones) for a in bpy.data.armatures),
        uv=sum(len(o.data.uv_layers) > 0 for o in meshes),
        materials=len(set(m.name for o in meshes for m in o.data.materials if m)),
        images=len(bpy.data.images),
        shapes=sum(len(k.key_blocks) - 1 for k in bpy.data.shape_keys),
        actions=[list(a.frame_range) for a in bpy.data.actions],
    )


def summary(scene, times):
    frames = []
    for t in times:
        depsgraph = seek(scene, t)
        points = np.concatenate([vertices(o, depsgraph) for o in scene.objects if o.type == "MESH"])
        if not np.isfinite(points).all():
            raise ValueError("Non-finite calibration geometry")
        weights = [k.value for data in bpy.data.shape_keys for k in list(data.key_blocks)[1:]]
        frames.append({"time": t, "boxes": boxes(points), "weights": weights})
    return {**inventory(scene), "frames": frames}


def boxes(points):
    bounds = {}
    for owner, offset in [("near", np.zeros(3)), ("far", OFFSET)]:
        pts = points[np.abs(points[:, 0] - offset[0]) < 2000] - offset
        if not len(pts):
            continue
        for part, mask in [("bar", pts[:, 0] < -550), ("figure", pts[:, 0] >= -550)]:
            if not np.any(mask):
                raise ValueError("Missing " + owner + " " + part)
            bounds[owner + "-" + part] = np.stack(
                (pts[mask].min(axis=0), pts[mask].max(axis=0))
            ).tolist()
    return bounds


def render(scene, t, name, role=None):
    depsgraph = seek(scene, t)
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = 8
    scene.cycles.max_bounces = 3
    scene.cycles.use_denoising = True
    scene.cycles.denoiser = "OPENIMAGEDENOISE"
    if hasattr(scene.cycles, "denoising_use_gpu"):
        scene.cycles.denoising_use_gpu = False
    scene.render.threads_mode = "FIXED"
    scene.render.threads = 4
    scene.render.resolution_x = 896 if role else 672
    scene.render.resolution_y = 504 if role else 672
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    scene.world = bpy.data.worlds.new("Calibration daylight")
    scene.world.color = (0.35, 0.41, 0.45)
    center = Vector((0, 0, 0.86))
    radius = 1.0
    if role == "animal":
        # A terrain-free delivery can be kilometres from the scene origin.
        # Keep the shot direction, then frame and light the deformed body.
        points = (
            np.concatenate([vertices(o, depsgraph) for o in scene.objects if o.type == "MESH"])
            / 1000.0
        )
        center = Vector((points.max(axis=0) + points.min(axis=0)) * 0.5)
        original = next(o for o in scene.objects if o.type == "CAMERA")
        ray = (original.matrix_world.translation - center).normalized()
        camera = bpy.data.objects.new("Inspection lens", bpy.data.cameras.new("Inspection lens"))
        scene.collection.objects.link(camera)
        camera.rotation_euler = (-ray).to_track_quat("-Z", "Y").to_euler()
        coords = (points - np.array(center)) @ np.array(camera.rotation_euler.to_matrix())
        extent = np.abs(coords).max(axis=0)
        radius = max(0.2, max(extent))
        camera.location = center + ray * (radius * 6.0)
        camera.data.type = "ORTHO"
        camera.data.ortho_scale = max(extent[0], extent[1] * 16 / 9) * 2.34
        background = scene.world.node_tree.nodes.get("Background")
        if background:
            background.inputs["Color"].default_value = (0.24, 0.32, 0.4, 1)
    elif role == "operator":
        camera = next(o for o in scene.objects if o.type == "CAMERA")
    else:
        camera = bpy.data.objects.new("Check lens", bpy.data.cameras.new("Check lens"))
        scene.collection.objects.link(camera)
        camera.location = (1.1, -4, 1.58)
        camera.rotation_euler = (
            (Vector((-0.03, 0, 0.897)) - camera.location).to_track_quat("-Z", "Y").to_euler()
        )
        camera.data.type = "ORTHO"
        camera.data.ortho_scale = 2.13
    scene.camera = camera
    for i, (point, energy) in enumerate(
        [((-2.4, -3.6, 4.7), 380), ((3.7, -1.7, 3.8), 285), ((1.2, 2.4, 4.5), 425)]
    ):
        lamp = bpy.data.lights.new("Softbox " + str(i), type="AREA")
        lamp.energy = energy
        lamp.size = 3
        obj = bpy.data.objects.new(lamp.name, lamp)
        scene.collection.objects.link(obj)
        if role == "animal":
            local = [(-2.2, 2.4, 3.8), (2.2, 1.3, 3.1), (1.6, 2.5, -2.8)][i]
            obj.location = center + (camera.rotation_euler.to_matrix() @ Vector(local)) * radius
            lamp.energy *= 1.8 * radius**2
            lamp.size *= radius
        else:
            obj.location = point
        obj.rotation_euler = (center - obj.location).to_track_quat("-Z", "Y").to_euler()
    scene.render.filepath = str(out / (name + ".png"))
    bpy.ops.render.render(write_still=True)


def reference(name, path):
    data = json.loads((out / (name + "-reference.json")).read_bytes())
    if data["sha256"] != hashlib.sha256(path.read_bytes()).hexdigest():
        raise ValueError("File changed. Run the independent loader check again.")
    return data


def gauge_check():
    report = {}
    for name in ("Gauge", "Gauge-articulated", "Gauge-static"):
        path = out / (name + ".glb")
        data = reference(name, path)
        scene = load(path, 120)
        times = [s["time"] for s in data["samples"]]
        actual = summary(scene, times)
        raw = json.loads((out / "Gauge-reference.json").read_bytes())
        frames = {row["time"]: row for row in raw["samples"]}
        errors = []
        weight_error = 0.0
        for row, blender_frame in zip(data["samples"], actual["frames"]):
            t = row["time"]
            values = [w for m in frames[t]["meshes"] for w in m.get("weights", [])]
            actual_weights = blender_frame["weights"]
            if not values or not actual_weights:
                raise ValueError("Missing animated mouth shape")
            weight_error = max(weight_error, max(abs(v - values[0]) for v in actual_weights))
            expected = boxes(
                np.array([xyz for m in frames[t]["meshes"] for xyz in (m["min"], m["max"])])
            )
            file = boxes(np.array([xyz for m in row["meshes"] for xyz in (m["min"], m["max"])]))
            if set(file) != set(blender_frame["boxes"]):
                raise ValueError("Mismatched gauge extent sets")
            for key, measured in blender_frame["boxes"].items():
                part = key.split("-")[1]
                target = np.array(expected["near-" + part])
                extent = np.array(measured)
                errors.append(
                    dict(
                        time=t,
                        target=key,
                        studioMm=float(np.abs(file[key] - target).max()),
                        blenderMm=float(np.abs(extent - target).max()),
                        heightMm=float(extent[1, 2] - extent[0, 2]),
                    )
                )
        actual.pop("frames")
        checks = {}
        for owner in ("near", "far"):
            group = [r for r in errors if r["target"].startswith(owner)]
            if not group:
                continue
            checks[owner] = {
                metric: max(group, key=lambda r: r[metric]) for metric in ("studioMm", "blenderMm")
            }
            checks[owner]["barHeightMm"] = next(
                r["heightMm"] for r in group if r["target"].endswith("bar")
            )
            checks[owner]["figureHeightMm"] = next(
                r["heightMm"] for r in group if r["target"].endswith("figure")
            )
        report[name] = {
            **actual,
            "times": times,
            "bounds": checks,
            "weightError": weight_error,
            "validation": data["validation"],
            "sha256": data["sha256"],
        }
        if args.render and name == "Gauge-articulated":
            render(scene, 0.5, "Gauge-after")
    save("gauge-report", report)
    for result in report.values():
        if (
            result["weightError"] > 0.0001
            or result["materials"] != 6
            or result["uv"] != result["meshes"]
        ):
            raise ValueError("Lost surface or expression in calibration rig")
        for owner, sample in result["bounds"].items():
            limit = 0.1 if owner == "near" else 1
            if sample["blenderMm"]["blenderMm"] > limit or sample["studioMm"]["studioMm"] > limit:
                raise ValueError("Gauge outside " + owner + " measurement tolerance")
            if (
                abs(sample["barHeightMm"] - 1000) > limit
                or abs(sample["figureHeightMm"] - 1780) > limit
            ):
                raise ValueError("Incorrect metric scale")


def production_check():
    role = args.step
    file = getattr(args, role)
    if file is None:
        raise ValueError("Specify --" + role + " with the exported GLB")
    data = reference(role, file)
    scene = load(file, args.fps)
    baselines = {}
    objects = {o.data.name: o for o in scene.objects if o.type == "MESH"}
    report = {
        **inventory(scene),
        "sha256": data["sha256"],
        "bytes": data["bytes"],
        "durationSeconds": data["duration"],
        "validation": data["validation"],
        "fps": args.fps,
        "times": [],
        "vertices": 0,
        "worst": {},
        "weights": 0,
        "weightError": 0.0,
        "jointSamples": 0,
        "jointError": {"mm": 0.0},
        "turnError": {"degrees": 0.0},
    }
    for row in data["samples"]:
        t = row["time"]
        depsgraph = seek(scene, t)
        report["times"].append(t)
        bones = {}
        for obj in scene.objects:
            if obj.type != "ARMATURE":
                continue
            arm = obj.evaluated_get(depsgraph)
            for bone in arm.pose.bones:
                bones[bone.name] = arm.matrix_world @ bone.matrix
        for row_joint in row["joints"]:
            name = row_joint["name"]
            world = bones[name]
            mm = float(
                np.linalg.norm(
                    np.array(world.translation, dtype=np.float64) * 1000.0 - row_joint["point"]
                )
            )
            # Blender may choose a different display axis for a bone. Compare
            # the world rotation since frame zero, cancelling the fixed offset.
            x, y, z, w = row_joint["rotation"]
            ref = Quaternion((w, x, y, z))
            seen = world.to_quaternion()
            if name not in baselines:
                baselines[name] = (ref.inverted(), seen.inverted())
            ra, rb = baselines[name]
            a, b = np.array(ref @ ra, dtype=np.float64), np.array(seen @ rb, dtype=np.float64)
            dot = abs(np.dot(a, b) / (np.linalg.norm(a) * np.linalg.norm(b)))
            if not np.isfinite(mm) or not np.isfinite(dot):
                raise ValueError("Non-finite joint")
            angle = math.degrees(2 * math.acos(min(1.0, dot)))
            report["jointSamples"] += 1
            if report["jointError"]["mm"] < mm:
                report["jointError"] = {"mm": mm, "time": t, "name": name}
            if report["turnError"]["degrees"] < angle:
                report["turnError"] = {"degrees": angle, "time": t, "name": name}
        for mesh in row["meshes"]:
            obj = objects["Mesh_" + str(mesh["index"])]
            pts = vertices(obj, depsgraph)
            if len(pts) != mesh["count"]:
                raise ValueError("Vertex count mismatch on " + mesh["name"])
            sample = pts[mesh["selected"]]
            error = np.linalg.norm(sample - np.array(mesh["points"]), axis=1)
            if not np.isfinite(error).all():
                raise ValueError("Non-finite deformed vertex")
            name = mesh["name"]
            report["vertices"] += len(error)
            worst = float(error.max())
            if name not in report["worst"] or report["worst"][name]["mm"] < worst:
                i = int(error.argmax())
                report["worst"][name] = {"time": t, "mm": worst, "vertex": mesh["selected"][i]}
            if mesh.get("weights"):
                weights = [b.value for b in list(obj.data.shape_keys.key_blocks)[1:]]
                if len(weights) != len(mesh["weights"]):
                    raise ValueError("Missing morph target")
                delta = float(np.abs(np.array(weights) - mesh["weights"]).max())
                report["weightError"] = max(delta, report["weightError"])
                report["weights"] += len(weights)
    save(role + "-report", report)
    if args.render:
        render(scene, min(12, data["duration"]), role.title() + "-Blender", role=role)
    if (
        max(s["mm"] for s in report["worst"].values()) > 2
        or report["weightError"] > 0.0001
        or report["jointError"]["mm"] > 1
        or report["turnError"]["degrees"] > 0.25
        or report["jointSamples"] != len(report["times"]) * report["joints"]
    ):
        raise ValueError(role.title() + " transfer exceeds the pose threshold")


if __name__ == "__main__":
    {"make": build, "check": gauge_check, "operator": production_check, "animal": production_check}[
        args.step
    ]()
