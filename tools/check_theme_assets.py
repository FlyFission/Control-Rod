"""The passive-SVG gate: an SVG may hold only drawing elements and attributes, nothing that runs or loads."""
import re
import xml.etree.ElementTree as ET

ELEMENTS = {'svg','g','path','rect','circle','ellipse','line','polyline','polygon','defs','linearGradient','radialGradient','stop','clipPath','mask','title','desc','use'}
ATTRS = {'id','xmlns','version','width','height','viewBox','x','y','x1','x2','y1','y2','cx','cy','r','rx','ry','d','points','fill','fill-opacity','fill-rule','stroke','stroke-width','stroke-opacity','stroke-linecap','stroke-linejoin','stroke-dasharray','opacity','transform','gradientUnits','gradientTransform','offset','stop-color','stop-opacity','clip-path','mask','href','preserveAspectRatio','shape-rendering'}


def check_svg(raw):
    if len(raw) > 1024*1024:
        return ['SVG exceeds byte limit']
    if re.search(rb'<!\s*(DOCTYPE|ENTITY)', raw, re.I):
        return ['DTD/entity declarations are forbidden']
    try:
        tree = ET.fromstring(raw)
    except ET.ParseError:
        return ['Invalid SVG/XML']
    errors = []
    for node in tree.iter():
        tag = node.tag.split('}')[-1]
        if tag not in ELEMENTS:
            errors.append(f'Forbidden SVG element {tag}')
        for key, value in node.attrib.items():
            name = key.split('}')[-1]
            if name not in ATTRS:
                errors.append(f'Forbidden attribute {name}')
            if name == 'href' and not re.fullmatch(r'#[\w-]+', value):
                errors.append('Only local fragment hrefs are permitted')
            if 'url(' in value.lower() and not re.fullmatch(r'url\(#[\w-]+\)', value):
                errors.append('Only local paint/clip references are permitted')
            if re.search(r'(?:https?:|data:|javascript:|file:|//)', value, re.I):
                errors.append('External references are forbidden')
    if tree.tag.split('}')[-1] != 'svg':
        errors.append('Root must be SVG')
    return errors
